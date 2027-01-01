import { createMatrixOracleVisualizer } from "./matrix-oracle.js";
import { createLetterpressVisualizer } from "./letterpress.js";

const $ = (id) => document.getElementById(id);

const audio = $("main-audio");
const frame = $("imm-frame");
const drawer = $("library-drawer");
const backdrop = $("drawer-backdrop");
const openDrawerBtn = $("btn-open-drawer");
const trackListEl = $("track-list");
const folderPickerBtn = $("btn-folder-picker");
const folderPickerLabel = $("folder-picker-label");
const folderDropdownMenu = $("folder-dropdown-menu");
const folderMenuList = $("folder-menu-list");
const summaryEl = $("library-summary");
const navPanel = $("nav-panel");
const navStatus = $("nav-status");
const toastEl = $("toast");
const swipeCanvasEl = $("swipe-canvas");

const SWIPE_DEADZONE = 16;
const SWIPE_TRIGGER = 80;
const SWIPE_RATIO = 1.5;

const LOOP_KEY = "yoyo_music_loop";
const VOL_KEY = "yoyo_music_vol";
const LAST_TRACK_KEY = "yoyo_music_last_track";
const LAST_QUEUE_SOURCE_KEY = "yoyo_music_queue_source";
const AUDIO_FX_KEY = "yoyo_music_audio_fx";
const UPDATE_AUTO_CHECK_KEY = "yoyo_music_update_auto_check";
const UPDATE_LAST_CHECK_KEY = "yoyo_music_update_last_check";
const UPDATE_IGNORED_VERSION_KEY = "yoyo_music_update_ignored_version";
const CUSTOM_VIS_MODE_KEY = "yoyo_custom_visualizer_mode";
const MATRIX_ORACLE_MODE = "matrix-oracle";
const LETTERPRESS_MODE = "letterpress";
const UPDATE_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const LOOP_MODES = ["all", "one", "shuffle"];
const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const FALLBACK_COVER = "/immersive/covers/vinyl.webp";

const AGG_SOURCES_KEY = "yoyo_agg_sources";
const DOWNLOAD_BATCH_SIZE = 100;
const DOWNLOAD_ACTIVE_STATUSES = new Set(["queued", "resolving", "downloading", "tagging"]);

const NATIVE_AGG_SOURCES = [
  { id: "kugou", label: "酷狗" },
  { id: "qq", label: "QQ" },
  { id: "bodian", label: "波点" },
  { id: "netease", label: "网易云" },
];

const DEFAULT_PUBLIC_SOURCES = [
  { id: "5sing", label: "5sing", defaultEnabled: true, needsLogin: false },
  { id: "audius", label: "Audius", defaultEnabled: true, needsLogin: false },
  { id: "ccmixter", label: "ccMixter", defaultEnabled: true, needsLogin: false },
  { id: "wikimedia", label: "Wikimedia Commons", defaultEnabled: true, needsLogin: false },
  { id: "jamendo", label: "Jamendo", defaultEnabled: true, needsLogin: false },
  { id: "fma", label: "Free Music Archive", defaultEnabled: true, needsLogin: false },
  { id: "archive", label: "Internet Archive", defaultEnabled: false, needsLogin: false },
];

const PROVIDER_LABELS = {
  aggregate: "聚合搜索",
  kugou: "酷狗音乐",
  qq: "QQ 音乐",
  bodian: "波点音乐",
  netease: "网易云音乐",
  lxmusic: "洛雪音源",
  "5sing": "5sing",
  audius: "Audius",
  ccmixter: "ccMixter",
  wikimedia: "Wikimedia Commons",
  jamendo: "Jamendo",
  fma: "Free Music Archive",
  archive: "Internet Archive",
};

const PROVIDER_SHORT = {
  local: "本",
  navidrome: "云",
  kugou: "狗",
  qq: "Q",
  bodian: "波",
  netease: "网",
  lxmusic: "雪",
  "5sing": "5",
  audius: "A",
  ccmixter: "C",
  wikimedia: "W",
  jamendo: "J",
  fma: "F",
  archive: "IA",
};

const state = {
  folders: [],
  selectedFolder: "",
  likedSourceFilter: "all",
  storageDir: "",
  defaultStorageDir: "",
  appVersion: "",
  autoCheckUpdate: true,
  updateChecking: false,
  updateInfo: null,
  updateDownload: null,
  tracks: [],
  navidrome: null,
  activeTab: "all",
  searchQuery: "",
  selectedTrackId: "",
  playingTrack: null,
  queue: [],
  queueCleared: false,
  queueSource: { type: "all_local", value: "", label: "全部本地" },
  loopMode: "all",
  lastVol: 0.9,
  lyricsCache: {},
  tlyricsCache: {},
  rlyricsCache: {},
  fiaCache: {},
  parsedLyrics: [],
  parsedTLyrics: [],
  parsedRLyrics: [],
  drawerOpen: false,
  onlineProvider: "kugou",
  onlineTracks: [],
  onlinePlaylists: [],
  activePlaylistId: "",
  onlineSearchQuery: "",
  onlineSearchPage: 1,
  onlineSearchHasMore: false,
  onlineLoadingText: "",
  onlineStatus: {},
  onlineCache: {},
  onlineStatusCheckedAt: {},
  onlineStatusPending: {},
  qrChannel: "qq",
  lxStatus: { activeId: "", activeScript: null, scripts: [] },
  lxPlatform: "wy",
  lxQuality: (() => {
    const raw = localStorage.getItem("yoyo_lx_quality");
    if (raw === "flac24bit") {
      localStorage.setItem("yoyo_lx_quality", "flac");
      return "flac";
    }
    return raw === "128k" || raw === "320k" || raw === "flac" ? raw : "320k";
  })(),
  downloads: {},
  downloadQueue: { active: [], recent: [] },
  dlQueueOpen: false,
  publicMirrorEnabled: true,
  publicSources: DEFAULT_PUBLIC_SOURCES.slice(),
  aggSelectedSources: [],
  aggStatusMap: {},
  aggRunning: false,
  importedPlaylist: null,
  alignJob: { active: false, track_id: "", device_mode: "", stage: "", error: "" },
};

const STORAGE_PROMPTED_KEY = "yoyo_storage_prompted";
const PUBLIC_SOURCE_IDS = new Set(DEFAULT_PUBLIC_SOURCES.map((s) => s.id));

function isOnlineSource(source) {
  return (
    source === "kugou" ||
    source === "qq" ||
    source === "bodian" ||
    source === "netease" ||
    source === "lxmusic" ||
    PUBLIC_SOURCE_IDS.has(source)
  );
}

let dlEventSource = null;
let dlLibraryRefreshTimer = 0;
let aggEventSource = null;
let aggSearchSeq = 0;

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
let preampNode = null;
let bassBoostNode = null;
let limiterNode = null;
let makeupGainNode = null;
let fadeGainNode = null;
let effectChain = null;
let pauseFadeTimer = 0;
let eqFilters = [];
let eqEnabled = false;
let eqGains = new Array(10).fill(0);
let bassBoostDb = 0;
let spatialWidth = 0;
let reverbMix = 0;
let nightMode = false;

const DEFAULT_CHAIN_EFFECTS = Object.freeze({
  highpass: 20,
  lowpass: 20000,
  drive: 0,
  crush: 0,
  wow: 0,
  noise: 0,
  width: 1,
  space: 0,
  punch: 0,
});
const CHAIN_EFFECT_BOUNDS = {
  highpass: [20, 2000],
  lowpass: [500, 20000],
  drive: [0, 1],
  crush: [0, 1],
  wow: [0, 1],
  noise: [0, 1],
  width: [0, 2],
  space: [0, 1],
  punch: [0, 1],
};
let fxEffects = { ...DEFAULT_CHAIN_EFFECTS };

function normalizeChainEffects(raw, legacySpatial, legacyReverb) {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const [k, [min, max]] of Object.entries(CHAIN_EFFECT_BOUNDS)) {
    let val;
    if (Object.hasOwn(src, k) && Number.isFinite(Number(src[k]))) {
      val = Number(src[k]);
    } else if (k === "width" && legacySpatial !== undefined && Number.isFinite(Number(legacySpatial))) {
      val = Number((1 + Math.max(0, Math.min(100, Number(legacySpatial))) * 0.009).toFixed(2));
    } else if (k === "space" && legacyReverb !== undefined && Number.isFinite(Number(legacyReverb))) {
      val = Number((Math.max(0, Math.min(40, Number(legacyReverb))) / 100).toFixed(2));
    } else {
      val = DEFAULT_CHAIN_EFFECTS[k];
    }
    out[k] = Number(Math.max(min, Math.min(max, val)).toFixed(4));
  }
  return out;
}

function chainEffectsEqual(a, b) {
  return Object.keys(CHAIN_EFFECT_BOUNDS).every(
    (k) => Math.abs((a?.[k] ?? DEFAULT_CHAIN_EFFECTS[k]) - (b?.[k] ?? DEFAULT_CHAIN_EFFECTS[k])) < 1e-4
  );
}

const MAX_CUSTOM_FX_PRESETS = 6;
const EQ_LOUDNESS_WEIGHTS = [0.06, 0.08, 0.1, 0.12, 0.14, 0.16, 0.14, 0.1, 0.06, 0.04];
let customFxPresets = [];
let lastCustomFx = null;

const AUDIO_FX_PRESETS = {
  flat: { enabled: false, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bassBoost: 0, spatialWidth: 0, reverbMix: 0 },
  pop: { enabled: true, gains: [1, 2, 3, 1, 0, -1, 1, 2, 3, 2], bassBoost: 2, spatialWidth: 15, reverbMix: 0 },
  vocal: { enabled: true, gains: [-2, -1, 0, 2, 4, 4, 2, 0, -1, -2], bassBoost: 0, spatialWidth: 10, reverbMix: 8 },
  rock: { enabled: true, gains: [4, 3, 2, 0, -1, 0, 2, 3, 4, 3], bassBoost: 3, spatialWidth: 25, reverbMix: 5 },
  bass: { enabled: true, gains: [6, 5, 3, 1, 0, 0, 0, 1, 2, 1], bassBoost: 6, spatialWidth: 15, reverbMix: 0 },
  acg: { enabled: true, gains: [2, 2, 1, 0, 1, 2, 3, 4, 4, 3], bassBoost: 2, spatialWidth: 25, reverbMix: 8 },
  edm: { enabled: true, gains: [5, 4, 2, 0, -2, -1, 1, 3, 4, 3], bassBoost: 5, spatialWidth: 40, reverbMix: 10 },
  jazz: { enabled: true, gains: [2, 2, 1, 1, 0, 0, 1, 2, 2, 1], bassBoost: 1, spatialWidth: 30, reverbMix: 15 },
  cinema: { enabled: true, gains: [5, 4, 2, 0, -1, 1, 2, 3, 3, 2], bassBoost: 5, spatialWidth: 75, reverbMix: 22 },
  rap: { enabled: true, gains: [5, 4, 3, 1, -1, 0, 2, 2, 1, 1], bassBoost: 5, spatialWidth: 15, reverbMix: 0 },
  chill: { enabled: true, gains: [1, 1, 0, 0, 1, 1, 2, 2, 2, 1], bassBoost: 0, spatialWidth: 35, reverbMix: 18 },
};
for (const p of Object.values(AUDIO_FX_PRESETS)) {
  p.effects = normalizeChainEffects(null, p.spatialWidth, p.reverbMix);
}

function sanitizeFxSnapshot(raw) {
  if (!raw || typeof raw !== "object") return null;
  const gains = Array.isArray(raw.gains) && raw.gains.length === 10
    ? raw.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)))
    : null;
  if (!gains) return null;
  const spatial = Number.isFinite(Number(raw.spatialWidth)) ? Math.max(0, Math.min(100, Number(raw.spatialWidth))) : 0;
  const reverb = Number.isFinite(Number(raw.reverbMix)) ? Math.max(0, Math.min(40, Number(raw.reverbMix))) : 0;
  return {
    enabled: Boolean(raw.enabled),
    gains,
    bassBoost: Number.isFinite(Number(raw.bassBoost)) ? Math.max(0, Math.min(8, Number(raw.bassBoost))) : 0,
    spatialWidth: spatial,
    reverbMix: reverb,
    effects: normalizeChainEffects(raw.effects, spatial, reverb),
  };
}

function fxParamsMatch(p) {
  return (
    Boolean(p.enabled) === eqEnabled &&
    Number(p.bassBoost || 0) === bassBoostDb &&
    chainEffectsEqual(normalizeChainEffects(p.effects, p.spatialWidth, p.reverbMix), fxEffects) &&
    Array.isArray(p.gains) &&
    p.gains.length === 10 &&
    p.gains.every((v, i) => Number(v) === eqGains[i])
  );
}

function matchAudioFxPreset() {
  for (const [key, p] of Object.entries(AUDIO_FX_PRESETS)) {
    if (fxParamsMatch(p)) return key;
  }
  for (const p of customFxPresets) {
    if (fxParamsMatch(p)) return p.id;
  }
  return "custom";
}

function syncAudioFxUi() {
  const toggleBtn = $("btn-fx-toggle");
  if (toggleBtn) toggleBtn.classList.toggle("active", eqEnabled || nightMode);
  const enabledBtn = $("btn-fx-enabled");
  if (enabledBtn) {
    enabledBtn.classList.toggle("active", eqEnabled);
    enabledBtn.setAttribute("aria-pressed", String(eqEnabled));
    enabledBtn.textContent = eqEnabled ? "均衡器：开" : "均衡器：关";
  }
  const nightBtn = $("btn-fx-night");
  if (nightBtn) {
    nightBtn.classList.toggle("active", nightMode);
    nightBtn.setAttribute("aria-pressed", String(nightMode));
  }
  const bassRange = $("fx-bass-range");
  if (bassRange) bassRange.value = String(bassBoostDb);
  const bassVal = $("fx-bass-val");
  if (bassVal) bassVal.textContent = `${bassBoostDb % 1 === 0 ? bassBoostDb : bassBoostDb.toFixed(1)} dB`;
  const spatialRange = $("fx-spatial-range");
  if (spatialRange) spatialRange.value = String(spatialWidth);
  const spatialVal = $("fx-spatial-val");
  if (spatialVal) spatialVal.textContent = `${Math.round(spatialWidth)}%`;
  const reverbRange = $("fx-reverb-range");
  if (reverbRange) reverbRange.value = String(reverbMix);
  const reverbVal = $("fx-reverb-val");
  if (reverbVal) reverbVal.textContent = `${Math.round(reverbMix)}%`;
  const presetSel = $("fx-preset-select");
  if (presetSel) {
    presetSel.querySelectorAll('option[data-custom-fx="1"]').forEach((el) => el.remove());
    const customOpt = presetSel.querySelector('option[value="custom"]');
    customFxPresets.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      opt.dataset.customFx = "1";
      presetSel.insertBefore(opt, customOpt || null);
    });
    presetSel.value = matchAudioFxPreset();
  }
}

function fadeInAudio(ms = 20) {
  if (pauseFadeTimer) {
    clearTimeout(pauseFadeTimer);
    pauseFadeTimer = 0;
  }
  if (!fadeGainNode || !audioCtx) return;
  const t = audioCtx.currentTime;
  const g = fadeGainNode.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(Math.max(0.001, Math.min(g.value, 0.25)), t);
  g.linearRampToValueAtTime(1, t + ms / 1000);
}

function pauseWithFade(ms = 20) {
  if (pauseFadeTimer) {
    clearTimeout(pauseFadeTimer);
    pauseFadeTimer = 0;
  }
  if (audio.paused) return;
  if (!fadeGainNode || !audioCtx) {
    audio.pause();
    return;
  }
  const t = audioCtx.currentTime;
  const g = fadeGainNode.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0.001, t + ms / 1000);
  pauseFadeTimer = setTimeout(() => {
    pauseFadeTimer = 0;
    audio.pause();
    if (fadeGainNode && audioCtx) {
      fadeGainNode.gain.setValueAtTime(1, audioCtx.currentTime);
    }
  }, ms + 5);
}

function loadAudioFx() {
  try {
    const raw = localStorage.getItem(AUDIO_FX_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (typeof saved.enabled === "boolean") eqEnabled = saved.enabled;
    if (Array.isArray(saved.gains) && saved.gains.length === 10) {
      eqGains = saved.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
    }
    if (Number.isFinite(Number(saved.bassBoost))) {
      bassBoostDb = Math.max(0, Math.min(8, Number(saved.bassBoost)));
    }
    if (Number.isFinite(Number(saved.spatialWidth))) {
      spatialWidth = Math.max(0, Math.min(100, Number(saved.spatialWidth)));
    }
    if (Number.isFinite(Number(saved.reverbMix))) {
      reverbMix = Math.max(0, Math.min(40, Number(saved.reverbMix)));
    }
    fxEffects = normalizeChainEffects(saved.effects, spatialWidth, reverbMix);
    if (typeof saved.nightMode === "boolean") nightMode = saved.nightMode;
    if (Array.isArray(saved.customPresets)) {
      customFxPresets = saved.customPresets
        .map((item) => {
          const snap = sanitizeFxSnapshot(item);
          if (!snap || typeof item.id !== "string" || !item.id.trim()) return null;
          const label = String(item.label || "").trim().slice(0, 12) || "自定义预设";
          return { id: item.id.trim(), label, ...snap };
        })
        .filter(Boolean)
        .slice(0, MAX_CUSTOM_FX_PRESETS);
    }
    const loadedLast = sanitizeFxSnapshot(saved.lastCustom);
    if (loadedLast) lastCustomFx = loadedLast;
  } catch {}
}

function saveAudioFx() {
  try {
    localStorage.setItem(
      AUDIO_FX_KEY,
      JSON.stringify({
        enabled: eqEnabled,
        gains: eqGains,
        bassBoost: bassBoostDb,
        spatialWidth,
        reverbMix,
        effects: { ...fxEffects },
        nightMode,
        customPresets: customFxPresets,
        lastCustom: lastCustomFx,
      })
    );
  } catch {}
}

function calcPreampGain() {
  if (!eqEnabled) return 1;
  let weightedPos = 0;
  for (let i = 0; i < 10; i += 1) {
    if (eqGains[i] > 0) weightedPos += eqGains[i] * EQ_LOUDNESS_WEIGHTS[i];
  }
  const maxEq = Math.max(0, ...eqGains);
  const attenDb = Math.min(6, weightedPos * 0.85 + maxEq * 0.15 + bassBoostDb * 0.25 + Math.max(0, fxEffects.width - 1) * 0.8);
  return Math.pow(10, -attenDb / 20);
}

// 以下效果链算法移植自 Folia src/services/audioEffects/。
function createSaturationCurve(amount) {
  if (amount <= 0) return null;
  const shape = 1 + amount * 4;
  const scale = Math.tanh(shape);
  const refAmp = 0.5;
  const cycles = 1024;
  let energy = 0;
  for (let i = 0; i < cycles; i += 1) {
    const inp = refAmp * Math.sin((2 * Math.PI * i) / cycles);
    const shaped = Math.tanh(shape * inp) / scale;
    energy += shaped * shaped;
  }
  const shapedRms = Math.sqrt(energy / cycles);
  const comp = shapedRms > 0 ? (refAmp / Math.SQRT2) / shapedRms : 1;
  const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i += 1) {
    const inp = (i / 1023) * 2 - 1;
    curve[i] = (Math.tanh(shape * inp) / scale) * comp;
  }
  return curve;
}

function createBitCrushCurve(amount) {
  if (amount <= 0) return null;
  const bits = 16 - Math.sqrt(amount) * 12;
  const steps = Math.max(2, 2 ** (bits - 1));
  const curve = new Float32Array(8192);
  for (let i = 0; i < 8192; i += 1) {
    const inp = (i / 8191) * 2 - 1;
    curve[i] = Math.max(-1, Math.min(1, Math.round(inp * steps) / steps));
  }
  return curve;
}

function createVinylNoiseBuffer(ctx) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 3));
  const buf = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buf.getChannelData(ch);
    let crackle = 0;
    for (let i = 0; i < length; i += 1) {
      if (Math.random() < 0.0007) crackle = Math.random() * 2 - 1;
      crackle *= 0.88;
      data[i] = (Math.random() * 2 - 1) * 0.12 + crackle * 0.9;
    }
  }
  return buf;
}

function createReverbImpulse(ctx, seconds = 2.2, decay = 2.8) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const progress = i / length;
      data[i] = (Math.random() * 2 - 1) * (1 - progress) ** decay;
    }
  }
  return buf;
}

function createHostEffectChain(ctx, input, output) {
  const mkGain = (v) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  const mkRelease = () => {
    let timer = null;
    return {
      cancel: () => { if (timer !== null) { clearTimeout(timer); timer = null; } },
      schedule: (fn) => { if (timer === null) timer = setTimeout(() => { timer = null; fn(); }, 800); },
    };
  };

  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.Q.value = 0.7;
  highpass.frequency.value = 20;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.Q.value = 0.7;
  lowpass.frequency.value = Math.min(20000, ctx.sampleRate * 0.475);

  const filterBypass = mkGain(1);
  const filterReturn = mkGain(0);

  const drive = ctx.createWaveShaper();
  drive.oversample = "4x";
  const crush = ctx.createWaveShaper();

  const wowDelay = ctx.createDelay(0.2);
  wowDelay.delayTime.value = 0;

  const stereoInput = ctx.createGain();
  stereoInput.channelCount = 2;
  stereoInput.channelCountMode = "explicit";
  stereoInput.channelInterpretation = "speakers";
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  const leftDirect = mkGain(1);
  const rightDirect = mkGain(1);
  const leftCross = mkGain(0);
  const rightCross = mkGain(0);

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = 0;
  compressor.knee.value = 30;
  compressor.ratio.value = 1;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.18;
  const makeup = mkGain(1);
  const dry = mkGain(1);
  const wetSend = mkGain(1);
  const wet = mkGain(0);
  const noiseGain = mkGain(0);

  // 截止滤波器默认走旁路，避免 20 Hz 高通相移在原声状态下抬高波峰。
  input.connect(filterBypass);
  input.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(filterReturn);
  filterBypass.connect(drive);
  filterReturn.connect(drive);
  drive.connect(crush);
  crush.connect(wowDelay);
  wowDelay.connect(stereoInput);
  stereoInput.connect(splitter);
  splitter.connect(leftDirect, 0, 0);
  splitter.connect(rightCross, 1, 0);
  splitter.connect(leftCross, 0, 0);
  splitter.connect(rightDirect, 1, 0);
  leftDirect.connect(merger, 0, 0);
  rightCross.connect(merger, 0, 0);
  leftCross.connect(merger, 0, 1);
  rightDirect.connect(merger, 0, 1);
  merger.connect(compressor);
  compressor.connect(makeup);
  makeup.connect(dry);
  makeup.connect(wetSend);
  dry.connect(output);
  wet.connect(output);
  noiseGain.connect(output);

  let lastDrive = -1;
  let lastCrush = -1;
  let convolver = null;
  const reverbRelease = mkRelease();
  let noiseSrc = null;
  let noiseFilter = null;
  const noiseRelease = mkRelease();
  let wowLfo = null;
  let flutterLfo = null;
  let wowDepth = null;
  let flutterDepth = null;
  const wowRelease = mkRelease();

  const teardownReverb = () => {
    if (!convolver) return;
    try { wetSend.disconnect(convolver); } catch {}
    try { convolver.disconnect(); } catch {}
    convolver = null;
  };
  const teardownNoise = () => {
    if (noiseSrc) {
      try { noiseSrc.stop(); } catch {}
      try { noiseSrc.disconnect(); } catch {}
      noiseSrc = null;
    }
    try { noiseFilter?.disconnect(); } catch {}
    noiseFilter = null;
  };
  const teardownWow = () => {
    [wowLfo, flutterLfo].forEach((osc) => {
      if (!osc) return;
      try { osc.stop(); } catch {}
      try { osc.disconnect(); } catch {}
    });
    try { wowDepth?.disconnect(); } catch {}
    try { flutterDepth?.disconnect(); } catch {}
    wowLfo = null;
    flutterLfo = null;
    wowDepth = null;
    flutterDepth = null;
  };
  const startLfo = (freq) => {
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    const depth = ctx.createGain();
    depth.gain.value = 0;
    osc.connect(depth);
    depth.connect(wowDelay.delayTime);
    osc.start();
    return { osc, depth };
  };

  return {
    apply(nextEffects, nextEnabled, immediate = false) {
      const active = nextEnabled ? normalizeChainEffects(nextEffects) : DEFAULT_CHAIN_EFFECTS;
      const t = ctx.currentTime;
      const ramp = (param, val, tc = 0.03) => {
        param.cancelScheduledValues(t);
        if (immediate) param.setValueAtTime(val, t);
        else param.setTargetAtTime(val, t, tc);
      };

      ramp(highpass.frequency, active.highpass);
      ramp(lowpass.frequency, Math.min(active.lowpass, ctx.sampleRate * 0.475));
      const filtersNeutral = active.highpass <= DEFAULT_CHAIN_EFFECTS.highpass
        && active.lowpass >= DEFAULT_CHAIN_EFFECTS.lowpass;
      ramp(filterBypass.gain, filtersNeutral ? 1 : 0);
      ramp(filterReturn.gain, filtersNeutral ? 0 : 1);

      if (active.drive !== lastDrive) {
        lastDrive = active.drive;
        drive.curve = createSaturationCurve(active.drive);
      }
      if (active.crush !== lastCrush) {
        lastCrush = active.crush;
        crush.curve = createBitCrushCurve(active.crush);
      }

      if (active.wow > 0) {
        wowRelease.cancel();
        if (!wowLfo) {
          const w = startLfo(0.7);
          wowLfo = w.osc;
          wowDepth = w.depth;
          const f = startLfo(6.8);
          flutterLfo = f.osc;
          flutterDepth = f.depth;
        }
        ramp(wowDelay.delayTime, 0.012, 0.08);
        ramp(wowDepth.gain, active.wow * 0.0045, 0.08);
        ramp(flutterDepth.gain, active.wow * 0.0006, 0.08);
      } else {
        ramp(wowDelay.delayTime, 0, 0.08);
        if (wowDepth && flutterDepth) {
          ramp(wowDepth.gain, 0, 0.08);
          ramp(flutterDepth.gain, 0, 0.08);
          wowRelease.schedule(teardownWow);
        }
      }

      if (active.noise > 0) {
        noiseRelease.cancel();
        if (!noiseSrc) {
          noiseFilter = ctx.createBiquadFilter();
          noiseFilter.type = "bandpass";
          noiseFilter.frequency.value = 2600;
          noiseFilter.Q.value = 0.5;
          noiseSrc = ctx.createBufferSource();
          noiseSrc.buffer = createVinylNoiseBuffer(ctx);
          noiseSrc.loop = true;
          noiseSrc.connect(noiseFilter);
          noiseFilter.connect(noiseGain);
          noiseSrc.start();
        }
        ramp(noiseGain.gain, (active.noise ** 1.4) * 0.55, 0.12);
      } else {
        ramp(noiseGain.gain, 0, 0.12);
        if (noiseSrc) noiseRelease.schedule(teardownNoise);
      }

      if (active.space > 0) {
        reverbRelease.cancel();
        if (!convolver) {
          convolver = ctx.createConvolver();
          convolver.normalize = true;
          convolver.buffer = createReverbImpulse(ctx);
          wetSend.connect(convolver);
          convolver.connect(wet);
        }
        ramp(wet.gain, active.space * 0.75, 0.08);
        ramp(dry.gain, 1 - active.space * 0.2, 0.08);
      } else {
        ramp(wet.gain, 0, 0.08);
        ramp(dry.gain, 1, 0.08);
        if (convolver) reverbRelease.schedule(teardownReverb);
      }

      const direct = (1 + active.width) / 2;
      const cross = (1 - active.width) / 2;
      ramp(leftDirect.gain, direct);
      ramp(rightDirect.gain, direct);
      ramp(leftCross.gain, cross);
      ramp(rightCross.gain, cross);

      ramp(compressor.threshold, -6 - active.punch * 26);
      ramp(compressor.ratio, 1 + active.punch * 7);
      ramp(compressor.knee, 30 - active.punch * 18);
      ramp(makeup.gain, Math.pow(10, (active.punch * 3) / 20));
    },
  };
}

function applyAudioEffects(immediate = false) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const setParam = (param, val, tc = 0.015) => {
    if (!param) return;
    if (immediate) param.setValueAtTime(val, t);
    else param.setTargetAtTime(val, t, tc);
  };
  setParam(preampNode?.gain, calcPreampGain());
  setParam(bassBoostNode?.gain, eqEnabled ? bassBoostDb : 0);
  if (eqFilters.length === 10) {
    eqFilters.forEach((f, i) => setParam(f.gain, eqEnabled ? eqGains[i] : 0));
  }
  effectChain?.apply(fxEffects, eqEnabled, immediate);
  if (limiterNode) {
    // 夜间模式使用更低阈值与中等压缩比均衡响度；平时仅作柔和防爆音软限幅。
    setParam(limiterNode.threshold, nightMode ? -18 : -1, 0.03);
    setParam(limiterNode.knee, nightMode ? 12 : 6, 0.03);
    setParam(limiterNode.ratio, nightMode ? 5 : 10, 0.03);
    setParam(limiterNode.attack, nightMode ? 0.005 : 0.002, 0.03);
    setParam(limiterNode.release, nightMode ? 0.18 : 0.08, 0.03);
  }
  // 夜间压缩压低动态峰值后，用独立增益补回整体响度。
  setParam(makeupGainNode?.gain, nightMode ? Math.pow(10, 3.5 / 20) : 1, 0.03);
}

loadAudioFx();
let toastTimer = 0;
let resolveHintTimer = 0;
let resolvePollTimer = 0;
let resolveHintShown = false;
let swipeToastActive = false;
let lastMediaMetaKey = "";
let skipTimer = 0;
let consecutivePlayErrors = 0;
let lastFailedTrackId = "";
let retriedTrackId = "";
let shownLxAlertKey = "";
let announcedAudioInfoKey = "";
let prefetchedNextKey = "";
let prefetchTimer = 0;
const LX_PLAT_LABELS = { all: "聚合", wy: "网易云", tx: "QQ", kg: "酷狗", kw: "酷我", mg: "咪咕" };

function showToast(msg, isError = false) {
  if (!toastEl) return;
  resolveHintShown = false;
  swipeToastActive = false;
  toastEl.textContent = msg;
  toastEl.classList.toggle("error", Boolean(isError));
  toastEl.classList.remove("swipe-ready");
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, isError ? 4500 : 2400);
}

function showResolveStatusToast(msg) {
  if (!toastEl || !msg) return;
  swipeToastActive = false;
  toastEl.textContent = msg;
  toastEl.classList.remove("error", "swipe-ready");
  toastEl.hidden = false;
  resolveHintShown = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
    resolveHintShown = false;
  }, 15000);
}

function showSwipeToast(msg, isReady = false) {
  if (!toastEl || !msg) return;
  clearTimeout(toastTimer);
  toastTimer = 0;
  resolveHintShown = false;
  swipeToastActive = true;
  if (toastEl.textContent !== msg) toastEl.textContent = msg;
  toastEl.classList.remove("error");
  toastEl.classList.toggle("swipe-ready", Boolean(isReady));
  toastEl.hidden = false;
}

function hideSwipeToast() {
  if (!swipeToastActive) return;
  swipeToastActive = false;
  if (!toastEl) return;
  toastEl.classList.remove("swipe-ready");
  toastEl.hidden = true;
}

function stopResolveStatusWatch({ hideToast = false } = {}) {
  clearTimeout(resolveHintTimer);
  clearInterval(resolvePollTimer);
  resolveHintTimer = 0;
  resolvePollTimer = 0;
  if (hideToast && resolveHintShown) {
    clearTimeout(toastTimer);
    toastTimer = 0;
    if (toastEl) toastEl.hidden = true;
  }
  resolveHintShown = false;
}

function startResolveStatusWatch(track) {
  stopResolveStatusWatch({ hideToast: true });
  if (!track || !isOnlineSource(track.source)) return;
  const watchId = track.id;
  const qParam = track.source === "lxmusic" && state.lxQuality
    ? `?quality=${encodeURIComponent(state.lxQuality)}`
    : "";
  const fallbackLabel = PROVIDER_LABELS[track.source] || "在线音源";
  resolveHintTimer = setTimeout(() => {
    resolveHintTimer = 0;
    if (state.selectedTrackId !== watchId || audio.paused || audio.readyState >= 3) return;
    const poll = async () => {
      if (state.selectedTrackId !== watchId || audio.paused) {
        stopResolveStatusWatch();
        return;
      }
      try {
        const info = await apiJson(`/api/library/tracks/${encodeURIComponent(watchId)}/audio-info${qParam}`);
        if (state.selectedTrackId !== watchId || audio.paused) {
          stopResolveStatusWatch();
          return;
        }
        if (info?.resolving && info.status) {
          showResolveStatusToast(info.status);
        } else if (info?.cached) {
          if (resolveHintShown) {
            showResolveStatusToast(`正在缓冲「${track.title || ""}」…`);
          }
          clearInterval(resolvePollTimer);
          resolvePollTimer = 0;
        } else if (!resolveHintShown) {
          showResolveStatusToast(`正在解析 ${fallbackLabel}…`);
        }
      } catch {
        if (!resolveHintShown && state.selectedTrackId === watchId && !audio.paused) {
          showResolveStatusToast(`正在解析 ${fallbackLabel}…`);
        }
      }
    };
    void poll();
    resolvePollTimer = setInterval(() => void poll(), 500);
  }, 600);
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

function audioUrlFor(track, forceRefresh = false) {
  const base = `/api/library/tracks/${encodeURIComponent(track.id)}/audio`;
  const params = new URLSearchParams();
  if (track.source === "lxmusic" && state.lxQuality) {
    params.set("quality", state.lxQuality);
  }
  if (forceRefresh) {
    params.set("refresh", "1");
    params.set("_t", String(Date.now()));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

const INLINE_WORD_TIME_RE = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const LRC_OFFSET_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

function parseStampSeconds(minStr, secStr, fracStr) {
  const min = Number(minStr) || 0;
  const sec = Number(secStr) || 0;
  if (!fracStr) return min * 60 + sec;
  const frac = fracStr.length === 3 ? Number(fracStr) / 1000 : Number(fracStr) / Math.pow(10, fracStr.length);
  return min * 60 + sec + frac;
}

function parseInlineEnhancedWords(rawContent, offsetSec) {
  INLINE_WORD_TIME_RE.lastIndex = 0;
  const tags = [...rawContent.matchAll(INLINE_WORD_TIME_RE)];
  if (!tags.length) return { text: rawContent.trim(), words: [] };
  const words = [];
  const prefix = rawContent.slice(0, tags[0].index);
  if (prefix) {
    const firstT = Math.max(0, parseStampSeconds(tags[0][1], tags[0][2], tags[0][3]) - offsetSec);
    words.push({ text: prefix, startTime: firstT, endTime: firstT + 0.2 });
  }
  for (let i = 0; i < tags.length; i += 1) {
    const m = tags[i];
    const startTime = Math.max(0, parseStampSeconds(m[1], m[2], m[3]) - offsetSec);
    const segStart = m.index + m[0].length;
    const segEnd = i + 1 < tags.length ? tags[i + 1].index : rawContent.length;
    const segText = rawContent.slice(segStart, segEnd);
    const nextStart = i + 1 < tags.length
      ? Math.max(startTime + 0.05, parseStampSeconds(tags[i + 1][1], tags[i + 1][2], tags[i + 1][3]) - offsetSec)
      : startTime + 0.35;
    if (segText) {
      words.push({ text: segText, startTime, endTime: nextStart });
    }
  }
  const text = rawContent.replace(INLINE_WORD_TIME_RE, "").trim();
  return { text, words };
}

const LX_WORD_TIME_RE = /<(\d+),(\d+)>/g;

function parseLxInlineWords(rawContent, lineStartSec, offsetSec) {
  LX_WORD_TIME_RE.lastIndex = 0;
  const tags = [...rawContent.matchAll(LX_WORD_TIME_RE)];
  if (!tags.length) return { text: rawContent.trim(), words: [] };
  const words = [];
  for (let i = 0; i < tags.length; i += 1) {
    const m = tags[i];
    const startMs = Number(m[1]) || 0;
    const durMs = Number(m[2]) || 0;
    const segStart = m.index + m[0].length;
    const segEnd = i + 1 < tags.length ? tags[i + 1].index : rawContent.length;
    const segText = rawContent.slice(segStart, segEnd);
    const startTime = Math.max(0, lineStartSec + startMs / 1000 - offsetSec);
    const endTime = Math.max(startTime + 0.03, startTime + durMs / 1000);
    if (segText) words.push({ text: segText, startTime, endTime });
  }
  const text = rawContent.replace(LX_WORD_TIME_RE, "").trim();
  return { text, words };
}

function parseLrc(text) {
  const out = [];
  if (!text) return out;
  const lines = String(text).split(/\r?\n/);
  let offsetSec = 0;
  for (const raw of lines) {
    const om = raw.trim().match(LRC_OFFSET_RE);
    if (om) {
      offsetSec = (Number(om[1]) || 0) / 1000;
      break;
    }
  }
  const re = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of lines) {
    const matches = [...raw.matchAll(re)];
    if (!matches.length) continue;
    const body = raw.replace(re, "");
    const parsed = parseInlineEnhancedWords(body, offsetSec);
    for (const m of matches) {
      const t = Math.max(0, parseStampSeconds(m[1], m[2], m[3]) - offsetSec);
      const lxParsed = !parsed.words.length ? parseLxInlineWords(body, t, 0) : parsed;
      const item = { t, startTime: t, text: lxParsed.text, fullText: lxParsed.text };
      if (lxParsed.words.length) item.words = lxParsed.words;
      out.push(item);
    }
  }
  out.sort((a, b) => a.t - b.t);
  for (let i = 0; i < out.length; i += 1) {
    const nextT = i + 1 < out.length ? out[i + 1].t : out[i].t + 5;
    out[i].endTime = Math.max(out[i].t + 0.25, nextT);
  }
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
    // 频谱分流在 EQ 之前，避免可视化随均衡器/前级衰减失真。
    src.connect(analyser);

    preampNode = audioCtx.createGain();
    bassBoostNode = audioCtx.createBiquadFilter();
    bassBoostNode.type = "lowshelf";
    bassBoostNode.frequency.value = 90;

    eqFilters = EQ_FREQS.map((freq, idx) => {
      const f = audioCtx.createBiquadFilter();
      f.type = idx === 0 ? "lowshelf" : idx === 9 ? "highshelf" : "peaking";
      f.frequency.value = freq;
      if (idx > 0 && idx < 9) f.Q.value = 1.4;
      return f;
    });

    limiterNode = audioCtx.createDynamicsCompressor();
    makeupGainNode = audioCtx.createGain();
    makeupGainNode.gain.value = 1;
    fadeGainNode = audioCtx.createGain();
    fadeGainNode.gain.value = 1;

    let node = src;
    node.connect(preampNode);
    node = preampNode;
    node.connect(bassBoostNode);
    node = bassBoostNode;
    eqFilters.forEach((f) => {
      node.connect(f);
      node = f;
    });

    effectChain = createHostEffectChain(audioCtx, node, limiterNode);

    limiterNode.connect(makeupGainNode);
    makeupGainNode.connect(fadeGainNode);
    fadeGainNode.connect(audioCtx.destination);
    applyAudioEffects(true);
    freqData = new Uint8Array(analyser.frequencyBinCount);
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  } catch {
    audioCtx = null;
    analyser = null;
    preampNode = null;
    bassBoostNode = null;
    effectChain = null;
    limiterNode = null;
    makeupGainNode = null;
    fadeGainNode = null;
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

function emitAudioFxChange() {
  const detail = getAudioEffects();
  try {
    window.dispatchEvent(new CustomEvent("yoyo-audio-fx-change", { detail }));
  } catch {}
  return detail;
}

function setAudioEffects(opts = {}) {
  if (typeof opts.enabled === "boolean") eqEnabled = opts.enabled;
  if (Array.isArray(opts.gains) && opts.gains.length === 10) {
    eqGains = opts.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
  }
  if (opts.bassBoost !== undefined && Number.isFinite(Number(opts.bassBoost))) {
    bassBoostDb = Math.max(0, Math.min(8, Number(opts.bassBoost)));
  }
  if (opts.effects && typeof opts.effects === "object") {
    fxEffects = normalizeChainEffects({ ...fxEffects, ...opts.effects });
    spatialWidth = Math.round(Math.max(0, Math.min(100, ((fxEffects.width - 1) / 0.9) * 100)));
    reverbMix = Math.round(Math.max(0, Math.min(40, fxEffects.space * 100)));
  } else {
    if (opts.spatialWidth !== undefined && Number.isFinite(Number(opts.spatialWidth))) {
      spatialWidth = Math.max(0, Math.min(100, Number(opts.spatialWidth)));
      fxEffects = { ...fxEffects, width: Number((1 + spatialWidth * 0.009).toFixed(2)) };
    }
    if (opts.reverbMix !== undefined && Number.isFinite(Number(opts.reverbMix))) {
      reverbMix = Math.max(0, Math.min(40, Number(opts.reverbMix)));
      fxEffects = { ...fxEffects, space: Number((reverbMix / 100).toFixed(2)) };
    }
  }
  if (typeof opts.nightMode === "boolean") nightMode = opts.nightMode;
  if (matchAudioFxPreset() === "custom") {
    lastCustomFx = {
      enabled: eqEnabled,
      gains: [...eqGains],
      bassBoost: bassBoostDb,
      spatialWidth,
      reverbMix,
      effects: { ...fxEffects },
    };
  }
  saveAudioFx();
  applyAudioEffects();
  syncAudioFxUi();
  return emitAudioFxChange();
}

function getAudioEffects() {
  return {
    enabled: eqEnabled,
    gains: [...eqGains],
    bassBoost: bassBoostDb,
    spatialWidth,
    reverbMix,
    effects: { ...fxEffects },
    nightMode,
    activePreset: matchAudioFxPreset(),
    customPresets: customFxPresets.map((p) => ({
      ...p,
      gains: [...p.gains],
      effects: normalizeChainEffects(p.effects, p.spatialWidth, p.reverbMix),
    })),
    hasLastCustom: Boolean(lastCustomFx),
    maxCustomPresets: MAX_CUSTOM_FX_PRESETS,
  };
}

function applyLastCustomAudioFx() {
  if (!lastCustomFx) return false;
  setAudioEffects(lastCustomFx);
  return true;
}

function nextCustomFxLabel() {
  const used = new Set(customFxPresets.map((p) => p.label));
  for (let i = 1; i <= MAX_CUSTOM_FX_PRESETS; i += 1) {
    const candidate = `自定义 ${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `自定义 ${customFxPresets.length + 1}`;
}

function saveCustomAudioFxPreset(name = "", overwriteId = "") {
  const trimmedName = String(name || "").trim().slice(0, 12);
  const existingIdx = overwriteId ? customFxPresets.findIndex((p) => p.id === overwriteId) : -1;
  if (existingIdx >= 0) {
    const prev = customFxPresets[existingIdx];
    customFxPresets[existingIdx] = {
      ...prev,
      label: trimmedName || prev.label,
      enabled: eqEnabled,
      gains: [...eqGains],
      bassBoost: bassBoostDb,
      spatialWidth,
      reverbMix,
      effects: { ...fxEffects },
    };
    saveAudioFx();
    applyAudioEffects();
    syncAudioFxUi();
    return { ok: true, id: prev.id, state: emitAudioFxChange() };
  }
  if (customFxPresets.length >= MAX_CUSTOM_FX_PRESETS) {
    return { ok: false, reason: "limit", state: getAudioEffects() };
  }
  const id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const label = trimmedName || nextCustomFxLabel();
  customFxPresets.push({
    id,
    label,
    enabled: eqEnabled,
    gains: [...eqGains],
    bassBoost: bassBoostDb,
    spatialWidth,
    reverbMix,
    effects: { ...fxEffects },
  });
  saveAudioFx();
  applyAudioEffects();
  syncAudioFxUi();
  return { ok: true, id, state: emitAudioFxChange() };
}

function deleteCustomAudioFxPreset(id) {
  const next = customFxPresets.filter((p) => p.id !== id);
  if (next.length !== customFxPresets.length) {
    customFxPresets = next;
    saveAudioFx();
    syncAudioFxUi();
  }
  return emitAudioFxChange();
}

function resetAudioEffects() {
  return setAudioEffects({ ...AUDIO_FX_PRESETS.flat, nightMode: false });
}

function setEqualizer(enabled, gains) {
  setAudioEffects({ enabled: Boolean(enabled), gains });
}

function getTabBaseTracks() {
  return state.tracks.filter((t) => {
    if (state.activeTab === "local" && t.source !== "local") return false;
    if (state.activeTab === "navidrome" && t.source !== "navidrome") return false;
    if (state.activeTab === "liked" && !t.liked) return false;
    return true;
  });
}

function getFilteredTracks() {
  if (state.activeTab === "online") {
    return state.onlineTracks;
  }
  const q = state.searchQuery.trim().toLowerCase();
  const folderFilter =
    state.activeTab === "navidrome" || state.activeTab === "liked" ? "" : state.selectedFolder;
  return getTabBaseTracks().filter((t) => {
    if (state.activeTab === "liked" && state.likedSourceFilter !== "all") {
      if (state.likedSourceFilter === "local" && t.source !== "local") return false;
      if (state.likedSourceFilter === "navidrome" && t.source !== "navidrome") return false;
      if (state.likedSourceFilter === "online" && !isOnlineSource(t.source)) return false;
    }
    if (folderFilter) {
      if (t.source !== "local") return false;
      if (folderFilter === "__standalone__") {
        if (t.folder_root) return false;
      } else if (t.folder_root !== folderFilter) {
        return false;
      }
    }
    if (q) {
      const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function formatTrackArtist(item) {
  if (!item) return "本地音乐";
  if (item.artist) return item.artist;
  if (item.album) return item.album;
  if (item.source === "navidrome") return "Navidrome";
  if (isOnlineSource(item.source)) return PROVIDER_LABELS[item.source] || "在线音乐";
  return "本地音乐";
}

function queueSourceKey(src) {
  if (!src || !src.type) return "all_local";
  return src.type === "folder" ? `folder:${src.value || ""}` : src.type;
}

function parseQueueSourceKey(key) {
  const k = String(key || "");
  if (k === "liked") return { type: "liked", value: "", label: "我的收藏" };
  if (k === "all") return { type: "all", value: "", label: "全部曲库" };
  if (k === "all_local") return { type: "all_local", value: "", label: "全部本地" };
  if (k === "standalone") return { type: "standalone", value: "", label: "单独添加" };
  if (k === "navidrome") return { type: "navidrome", value: "", label: "Navidrome" };
  if (k === "online") return { type: "online", value: "", label: "在线列表" };
  if (k.startsWith("folder:")) {
    const folder = k.slice("folder:".length);
    return { type: "folder", value: folder, label: folderDisplayName(folder) };
  }
  return { type: "all_local", value: "", label: "全部本地" };
}

function persistQueueSource(src) {
  if (!src || src.type === "custom" || src.type === "online") return;
  try {
    localStorage.setItem(LAST_QUEUE_SOURCE_KEY, queueSourceKey(src));
  } catch {}
}

function getTracksForQueueSource(src) {
  if (!src) return [];
  switch (src.type) {
    case "liked":
      return state.tracks.filter((t) => t.liked);
    case "all":
      return state.tracks.slice();
    case "all_local":
      return state.tracks.filter((t) => t.source === "local");
    case "folder":
      return state.tracks.filter((t) => t.source === "local" && t.folder_root === src.value);
    case "standalone":
      return state.tracks.filter((t) => t.source === "local" && !t.folder_root);
    case "navidrome":
      return state.tracks.filter((t) => t.source === "navidrome");
    case "online":
      return state.onlineTracks.slice();
    default:
      return state.queue.slice();
  }
}

function inferCurrentViewQueueSource() {
  if (state.activeTab === "online") return { type: "online", value: "", label: "在线列表" };
  if (state.activeTab === "liked") return { type: "liked", value: "", label: "我的收藏" };
  if (state.activeTab === "navidrome") return { type: "navidrome", value: "", label: "Navidrome" };
  if (state.selectedFolder === "__standalone__") {
    return { type: "standalone", value: "", label: "单独添加" };
  }
  if (state.selectedFolder) {
    return { type: "folder", value: state.selectedFolder, label: folderDisplayName(state.selectedFolder) };
  }
  const hasNonLocal = state.tracks.some((t) => t.source !== "local");
  if (state.activeTab === "all" && hasNonLocal) {
    return { type: "all", value: "", label: "全部曲库" };
  }
  return { type: "all_local", value: "", label: "全部本地" };
}

function buildQueueSources() {
  const sources = [];
  const likedCount = state.tracks.filter((t) => t.liked).length;
  const localCount = state.tracks.filter((t) => t.source === "local").length;
  const standaloneCount = state.tracks.filter((t) => t.source === "local" && !t.folder_root).length;
  const navCount = state.tracks.filter((t) => t.source === "navidrome").length;

  if (likedCount > 0 || state.queueSource?.type === "liked") {
    sources.push({ key: "liked", label: "我的收藏", count: likedCount });
  }
  if (state.tracks.length > localCount && (state.tracks.length > 0 || state.queueSource?.type === "all")) {
    sources.push({ key: "all", label: "全部曲库", count: state.tracks.length });
  }
  if (localCount > 0 || state.queueSource?.type === "all_local") {
    sources.push({ key: "all_local", label: "全部本地", count: localCount });
  }
  const folderCounts = new Map();
  for (const t of state.tracks) {
    if (t.source === "local" && t.folder_root) {
      folderCounts.set(t.folder_root, (folderCounts.get(t.folder_root) || 0) + 1);
    }
  }
  for (const folder of state.folders) {
    sources.push({
      key: `folder:${folder}`,
      label: folderDisplayName(folder),
      count: folderCounts.get(folder) || 0,
    });
  }
  if (standaloneCount > 0 || state.queueSource?.type === "standalone") {
    sources.push({ key: "standalone", label: "单独添加", count: standaloneCount });
  }
  if (navCount > 0 || state.queueSource?.type === "navidrome") {
    sources.push({ key: "navidrome", label: "Navidrome", count: navCount });
  }
  if (state.onlineTracks.length > 0 || state.queueSource?.type === "online") {
    sources.push({ key: "online", label: "在线列表", count: state.onlineTracks.length });
  }
  return sources;
}

function switchQueueSource(key) {
  const src = parseQueueSourceKey(key);
  const nextList = getTracksForQueueSource(src);
  state.queueSource = src;
  state.queue = nextList.slice();
  state.queueCleared = nextList.length === 0;
  persistQueueSource(src);
  notifySubscribers();
}

function replaceTrackInQueue(oldId, newTrack) {
  if (!oldId || !newTrack || !newTrack.id) return;
  if (state.queue.length) {
    const next = [];
    const seen = new Set();
    for (const item of state.queue) {
      const mapped = item.id === oldId ? newTrack : item;
      if (seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      next.push(mapped);
    }
    state.queue = next;
  }
  if (state.lyricsCache[oldId] && !state.lyricsCache[newTrack.id]) {
    state.lyricsCache[newTrack.id] = state.lyricsCache[oldId];
  }
  if (state.tlyricsCache[oldId] && !state.tlyricsCache[newTrack.id]) {
    state.tlyricsCache[newTrack.id] = state.tlyricsCache[oldId];
  }
  if (state.rlyricsCache[oldId] && !state.rlyricsCache[newTrack.id]) {
    state.rlyricsCache[newTrack.id] = state.rlyricsCache[oldId];
  }
  if (state.fiaCache[oldId] && !state.fiaCache[newTrack.id]) {
    state.fiaCache[newTrack.id] = state.fiaCache[oldId];
  }
  if (state.selectedTrackId === oldId) {
    // 正在播放的在线曲目已落盘为本地曲目：无缝升级状态而不打断当前音频流
    state.selectedTrackId = newTrack.id;
    state.playingTrack = { ...newTrack };
    try {
      localStorage.setItem(LAST_TRACK_KEY, newTrack.id);
    } catch {}
    syncActiveTrackRows();
  }
  notifySubscribers();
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
    artist: t ? formatTrackArtist(t) : "点击左上角「曲库」或直接拖入音乐文件",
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
    queueLabel: state.queueSource?.label || "播放队列",
    queueSourceKey: queueSourceKey(state.queueSource),
    queueSources: buildQueueSources(),
    storageDir: state.storageDir || "",
    defaultStorageDir: state.defaultStorageDir || "",
    islandSupported: Boolean(islandSupported),
    appVersion: state.appVersion || "",
    autoCheckUpdate: Boolean(state.autoCheckUpdate),
    updateChecking: Boolean(state.updateChecking),
    updateAvailableVersion: state.updateInfo?.has_update ? state.updateInfo.latest_version : "",
    playlist: list.map((item) => ({
      id: item.id,
      title: item.title,
      artist: formatTrackArtist(item),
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
    state.parsedRLyrics = [];
    return;
  }
  try {
    const res = await apiJson(`/api/library/tracks/${encodeURIComponent(trackId)}/lyrics`);
    const bestLyrics = res.lxlyric || res.lyrics || "";
    state.lyricsCache[trackId] = bestLyrics;
    state.tlyricsCache[trackId] = res.tlyric || "";
    state.rlyricsCache[trackId] = res.rlyric || "";
    state.fiaCache[trackId] = res.fia || "";
    if (state.selectedTrackId === trackId) {
      state.parsedLyrics = parseLrc(bestLyrics);
      state.parsedTLyrics = parseLrc(res.tlyric || "");
      state.parsedRLyrics = parseLrc(res.rlyric || "");
      notifySubscribers();
    }
  } catch {
    if (state.selectedTrackId === trackId) {
      state.parsedLyrics = [];
      state.parsedTLyrics = [];
      state.parsedRLyrics = [];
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
  fadeInAudio();
  audio.play().catch((err) => {
    if (err?.name === "AbortError") return;
    if (err?.name === "NotAllowedError") {
      showToast(`无法播放：${err?.message || "请点击播放按钮"}`, true);
      return;
    }
    handlePlayFailure(`无法播放：${err?.message || "请检查音源或网络"}`);
  });
}

async function selectTrack(trackId, autoPlay = true, nextQueue = null, nextSource = null) {
  clearTimeout(skipTimer);
  clearTimeout(prefetchTimer);
  skipTimer = 0;
  prefetchTimer = 0;
  lastFailedTrackId = "";
  retriedTrackId = "";
  announcedAudioInfoKey = "";
  prefetchedNextKey = "";
  const track =
    (Array.isArray(nextQueue) ? nextQueue.find((t) => t.id === trackId) : null) ||
    state.queue.find((t) => t.id === trackId) ||
    state.tracks.find((t) => t.id === trackId) ||
    state.onlineTracks.find((t) => t.id === trackId);
  if (!track) return;
  if (Array.isArray(nextQueue) && nextQueue.length) {
    state.queue = nextQueue.slice();
    state.queueCleared = false;
    if (nextSource) {
      state.queueSource = nextSource;
      persistQueueSource(nextSource);
    }
  } else if (!state.queue.some((t) => t.id === track.id)) {
    state.queue = [track];
    state.queueCleared = false;
    if (nextSource) {
      state.queueSource = nextSource;
      persistQueueSource(nextSource);
    }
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
  state.parsedRLyrics = parseLrc(state.rlyricsCache[track.id] || "");
  notifySubscribers();
  void loadLyricsFor(track.id);
  if (autoPlay) {
    playAudioWithFeedback();
    if (isOnlineSource(track.source)) startResolveStatusWatch(track);
    else stopResolveStatusWatch({ hideToast: true });
  } else {
    stopResolveStatusWatch({ hideToast: true });
  }
}

function peekStepTrack(delta) {
  const pool = state.queue.length ? state.queue : state.tracks;
  if (pool.length <= 1) return null;
  const idx = pool.findIndex((t) => t.id === state.selectedTrackId);
  const nextIdx = idx < 0 ? 0 : (idx + delta + pool.length) % pool.length;
  return pool[nextIdx] || null;
}

function stepTrack(delta) {
  const pool = state.queue.length ? state.queue : state.tracks;
  if (!pool.length) return;
  const target = peekStepTrack(delta) || pool[0];
  if (target) void selectTrack(target.id, true);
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
  state.queueSource = { type: "custom", value: "", label: "临时队列" };
  notifySubscribers();
}

function clearQueue() {
  state.queue = [];
  state.queueCleared = true;
  state.queueSource = { type: "custom", value: "", label: "临时队列" };
  notifySubscribers();
}

function playTrackNext(track) {
  if (!track) return;
  if (!state.selectedTrackId) {
    void selectTrack(track.id, true, [track], { type: "custom", value: "", label: "临时队列" });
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
  state.queueSource = { type: "custom", value: "", label: "临时队列" };
  notifySubscribers();
  showToast(`已设为下一首播放：${track.title}`);
}

function enqueueTrack(track) {
  if (!track) return;
  if (!state.selectedTrackId) {
    void selectTrack(track.id, true, [track], { type: "custom", value: "", label: "临时队列" });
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
  state.queueSource = { type: "custom", value: "", label: "临时队列" };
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
    pauseWithFade();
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

const VOLUME_KEY_STEP = 0.05;

function isBlockingOverlayOpen() {
  if (isContextMenuOpen()) return true;
  if (folderDropdownMenu && !folderDropdownMenu.hidden) return true;
  return [
    "qr-modal",
    "preview-confirm-modal",
    "storage-modal",
    "update-modal",
    "lx-settings-modal",
  ].some((id) => {
    const el = $(id);
    return Boolean(el && !el.hidden);
  });
}

function handleVolumeArrowKey(e) {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
    return false;
  }
  if (isBlockingOverlayOpen()) return false;
  // Use duck-typed closest() because iframe events come from another realm.
  if (
    typeof e.target?.closest === "function" &&
    e.target.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='slider'], [role='listbox'], [role='menu']"
    )
  ) {
    return false;
  }
  e.preventDefault();
  const base = audio.muted ? 0 : (Number.isFinite(audio.volume) ? audio.volume : 0.9);
  const delta = e.key === "ArrowUp" ? VOLUME_KEY_STEP : -VOLUME_KEY_STEP;
  const next = Math.max(0, Math.min(1, Math.round((base + delta) * 100) / 100));
  setVolume(next);
  showToast(`音量 ${Math.round(next * 100)}%`);
  return true;
}

function cycleLoop() {
  const idx = LOOP_MODES.indexOf(state.loopMode);
  state.loopMode = LOOP_MODES[(idx + 1) % LOOP_MODES.length];
  try {
    localStorage.setItem(LOOP_KEY, state.loopMode);
  } catch {}
  notifySubscribers();
}

async function toggleLikeApiOnly(trackId) {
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
    renderLikedFilters();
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
  return liked;
}

async function toggleLike(trackId = state.selectedTrackId) {
  if (!trackId) return;
  try {
    const target =
      state.onlineTracks.find((x) => x.id === trackId) ||
      state.tracks.find((x) => x.id === trackId) ||
      state.queue.find((x) => x.id === trackId) ||
      (state.playingTrack?.id === trackId ? state.playingTrack : null);

    // 在线歌曲首次点亮收藏：走路线 B，自动保存到「我的收藏」子目录并转本地（试听版会弹窗确认）
    if (target && isOnlineSource(target.source) && !target.liked) {
      await downloadOnlineTrack(target, { subdir: "liked", likeOnDone: true });
      return;
    }

    await toggleLikeApiOnly(trackId);
  } catch (err) {
    showToast(`操作失败：${err.message}`, true);
  }
}

function setDrawerOpen(open) {
  closeContextMenu();
  closeFolderDropdown();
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
      if (!audio.paused) fadeInAudio(18);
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
    setAudioEffects,
    getAudioEffects,
    applyLastCustomAudioFx,
    saveCustomAudioFxPreset,
    deleteCustomAudioFxPreset,
    resetAudioEffects,
    setSleepTimer,
    setAudioOutputDevice,
    shuffle: shuffleQueue,
    removeFromQueue,
    clearQueue,
    switchQueueSource,
    async pickStorageDir() {
      const invoke = window.__TAURI__?.core?.invoke;
      if (!invoke) {
        showToast("请在桌面端窗口中选择目录");
        return false;
      }
      const folder = await invoke("pick_folder");
      if (!folder) return false;
      try {
        const data = await apiJson("/api/library/storage-dir", {
          method: "POST",
          body: JSON.stringify({ path: folder }),
        });
        applyLibraryState(data);
        try {
          localStorage.setItem(STORAGE_PROMPTED_KEY, "1");
        } catch {}
        notifySubscribers();
        showToast(`音乐保存目录已设为：${effectiveStorageDir()}`);
        return true;
      } catch (err) {
        showToast(`保存目录失败：${err.message}`, true);
        return false;
      }
    },
    async openStorageDir() {
      const dir = effectiveStorageDir();
      if (!dir) return showToast("尚未设置存储目录");
      await revealPathInExplorer(dir);
    },
    async rescanLibrary() {
      await rescanLibrary();
    },
    openIslandMode() {
      if (islandSupported) openIslandMode();
    },
    async checkForUpdates() {
      return await checkForUpdates({ manual: true });
    },
    setAutoCheckUpdate(enabled) {
      setAutoCheckUpdate(Boolean(enabled));
    },
    openUpdateModal() {
      if (state.updateInfo?.has_update) {
        openUpdateModal(state.updateInfo);
      } else {
        void checkForUpdates({ manual: true });
      }
    },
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
      const cur = currentTrack();
      const quality = cur?.source === "lxmusic" ? (state.lxQuality || "") : "";
      try {
        const res = await apiJson(`/api/library/tracks/${encodeURIComponent(id)}/lyrics/align`, {
          method: "POST",
          body: JSON.stringify({ lyrics: text, quality }),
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
  let lastStage = "";
  alignPollTimer = setInterval(async () => {
    try {
      const res = await apiJson("/api/lyrics/align/status");
      const aj = res.align_job || {};
      if (aj.active) {
        if (aj.stage === "downloading" && lastStage !== "downloading") {
          showToast("首次使用自动对齐，正在下载离线模型（约 303 MB）…");
        } else if (aj.stage === "aligning" && lastStage === "downloading") {
          showToast("模型下载完成，正在对齐歌词…");
        }
        lastStage = aj.stage || "";
        state.alignJob = aj;
        notifySubscribers();
        return;
      }
      clearInterval(alignPollTimer);
      alignPollTimer = 0;
      const doneId = aj.track_id || state.alignJob?.track_id || "";
      if (aj.stage === "done" && doneId) {
        delete state.lyricsCache[doneId];
        delete state.tlyricsCache[doneId];
        delete state.rlyricsCache[doneId];
        delete state.fiaCache[doneId];
        try {
          localStorage.removeItem("yoyo_folia_lyric_offset_ms");
          const rawMap = localStorage.getItem("yoyo_folia_lyric_offset_by_track_v1");
          if (rawMap) {
            const map = JSON.parse(rawMap);
            if (map && typeof map === "object" && doneId in map) {
              delete map[doneId];
              localStorage.setItem("yoyo_folia_lyric_offset_by_track_v1", JSON.stringify(map));
            }
          }
        } catch {}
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
  if (typeof data.storage_dir === "string") {
    state.storageDir = data.storage_dir;
  } else if (data.storage_dir === null) {
    state.storageDir = "";
  }
  if (typeof data.default_storage_dir === "string" && data.default_storage_dir) {
    state.defaultStorageDir = data.default_storage_dir;
  }
  const trackById = new Map(state.tracks.map((t) => [t.id, t]));
  if (state.queueSource?.type === "folder" && !state.folders.includes(state.queueSource.value)) {
    state.queueSource = { type: "all_local", value: "", label: "全部本地" };
    persistQueueSource(state.queueSource);
  }
  if (state.queue.length) {
    state.queue = state.queue
      .filter((t) => trackById.has(t.id) || isOnlineSource(t.source))
      .map((t) => trackById.get(t.id) || t);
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
  renderLikedFilters();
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

function setFolderDropdownOpen(open) {
  if (!folderDropdownMenu || !folderPickerBtn) return;
  const next = Boolean(open);
  folderDropdownMenu.hidden = !next;
  folderPickerBtn.setAttribute("aria-expanded", String(next));
}

function closeFolderDropdown() {
  setFolderDropdownOpen(false);
}

function folderDisplayName(folder) {
  return folder.split(/[\\/]/).filter(Boolean).pop() || folder;
}

function reconcileSelectedFolder() {
  if (!state.selectedFolder) return;
  if (state.selectedFolder === "__standalone__") {
    const hasStandalone = state.tracks.some((t) => t.source === "local" && !t.folder_root);
    if (!hasStandalone) state.selectedFolder = "";
    return;
  }
  if (!state.folders.includes(state.selectedFolder)) {
    state.selectedFolder = "";
  }
}

function renderFolders() {
  if (!folderMenuList || !folderPickerLabel) return;
  reconcileSelectedFolder();

  const baseTracks = getTabBaseTracks();
  const standaloneCount = baseTracks.filter((t) => t.source === "local" && !t.folder_root).length;
  const folderCounts = new Map();
  for (const t of baseTracks) {
    if (t.source === "local" && t.folder_root) {
      folderCounts.set(t.folder_root, (folderCounts.get(t.folder_root) || 0) + 1);
    }
  }

  const allLabel =
    state.activeTab === "liked"
      ? "全部收藏"
      : state.activeTab === "all"
      ? "全部曲库"
      : "全部文件夹";

  if (!state.selectedFolder) {
    folderPickerLabel.textContent = `${allLabel} (${baseTracks.length})`;
    folderPickerBtn.title = allLabel;
  } else if (state.selectedFolder === "__standalone__") {
    folderPickerLabel.textContent = `单个文件 (${standaloneCount})`;
    folderPickerBtn.title = "单独添加的音频文件";
  } else {
    const name = folderDisplayName(state.selectedFolder);
    folderPickerLabel.textContent = `${name} (${folderCounts.get(state.selectedFolder) || 0})`;
    folderPickerBtn.title = state.selectedFolder;
  }

  folderMenuList.innerHTML = "";

  const appendItem = ({ value, name, title, count, removable, folderPath }) => {
    const item = document.createElement("div");
    item.className = "folder-menu-item";
    item.setAttribute("role", "option");
    const isActive = state.selectedFolder === value;
    item.classList.toggle("active", isActive);
    item.setAttribute("aria-selected", String(isActive));

    const nameEl = document.createElement("span");
    nameEl.className = "folder-menu-name";
    nameEl.textContent = name;
    if (title) nameEl.title = title;

    const meta = document.createElement("span");
    meta.className = "folder-menu-meta";
    const countEl = document.createElement("span");
    countEl.className = "folder-menu-count";
    countEl.textContent = `${count} 首`;
    meta.appendChild(countEl);

    if (removable && folderPath) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "folder-menu-remove";
      rm.textContent = "×";
      rm.title = "移除文件夹";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        void removeFolder(folderPath);
      });
      meta.appendChild(rm);

      item.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeFolderDropdown();
        openFolderContextMenu(e.clientX, e.clientY, folderPath);
      });
    }

    item.addEventListener("click", () => {
      state.selectedFolder = value;
      closeFolderDropdown();
      renderFolders();
      renderTracks();
    });

    item.append(nameEl, meta);
    folderMenuList.appendChild(item);
  };

  appendItem({ value: "", name: allLabel, title: allLabel, count: baseTracks.length });

  for (const folder of state.folders) {
    appendItem({
      value: folder,
      name: folderDisplayName(folder),
      title: folder,
      count: folderCounts.get(folder) || 0,
      removable: true,
      folderPath: folder,
    });
  }

  if (standaloneCount > 0) {
    appendItem({
      value: "__standalone__",
      name: "单个文件",
      title: "单独添加的音频文件",
      count: standaloneCount,
    });
  }
}

function renderLikedFilters() {
  const wrap = $("liked-source-filters");
  if (!wrap) return;
  const likedTracks = state.tracks.filter((t) => t.liked);
  const localCount = likedTracks.filter((t) => t.source === "local").length;
  const onlineCount = likedTracks.filter((t) => isOnlineSource(t.source)).length;
  const navCount = likedTracks.filter((t) => t.source === "navidrome").length;

  const opts = [{ id: "all", label: `全部 ${likedTracks.length}` }];
  if (localCount > 0) opts.push({ id: "local", label: `本地 ${localCount}` });
  if (onlineCount > 0) opts.push({ id: "online", label: `在线 ${onlineCount}` });
  if (navCount > 0) opts.push({ id: "navidrome", label: `Navidrome ${navCount}` });

  if (!opts.some((o) => o.id === state.likedSourceFilter)) {
    state.likedSourceFilter = "all";
  }

  wrap.innerHTML = "";
  for (const opt of opts) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `liked-filter-chip${state.likedSourceFilter === opt.id ? " active" : ""}`;
    btn.textContent = opt.label;
    btn.addEventListener("click", () => {
      state.likedSourceFilter = opt.id;
      renderLikedFilters();
      renderTracks();
    });
    wrap.appendChild(btn);
  }
}

const LOSSLESS_FORMATS = new Set(["flac", "wav"]);

function formatAudioQuality(t) {
  const a = t?.audio;
  if (!a || !a.format) return null;
  const fmt = String(a.format).toLowerCase();
  const fmtUpper = fmt.toUpperCase();
  const sr = Number(a.sample_rate) || 0;
  const bd = Number(a.bit_depth) || 0;
  const br = Number(a.bitrate) || 0;
  const details = [fmtUpper];
  if (bd > 0) details.push(`${bd}bit`);
  if (sr > 0) details.push(`${Number((sr / 1000).toFixed(1))}kHz`);
  if (br > 0) details.push(`${br} kbps`);
  const title = details.join(" · ");

  if (LOSSLESS_FORMATS.has(fmt)) {
    const isHiRes = bd >= 24 || sr > 48000;
    return {
      label: isHiRes ? "Hi-Res" : fmtUpper,
      tier: isHiRes ? "hires" : "lossless",
      title,
    };
  }
  if (br > 0) {
    return { label: `${br}k`, tier: br >= 256 ? "hq" : "sq", title };
  }
  return { label: fmtUpper, tier: "sq", title };
}

function renderTracks() {
  const list = getFilteredTracks();
  if (state.activeTab === "online") {
    if (state.importedPlaylist) {
      summaryEl.textContent = `导入歌单 · ${state.importedPlaylist.title} · ${list.length} 首歌曲`;
    } else if (state.onlineProvider === "aggregate") {
      summaryEl.textContent = `聚合搜索 · ${list.length} 首歌曲`;
    } else {
      const isPagedSearch = !state.activePlaylistId && state.onlineSearchQuery && list.length > 0;
      summaryEl.textContent = isPagedSearch
        ? `${PROVIDER_LABELS[state.onlineProvider]} · 第 ${state.onlineSearchPage} 页 · ${list.length} 首歌曲`
        : `${PROVIDER_LABELS[state.onlineProvider]} · ${list.length} 首歌曲`;
    }
  } else {
    summaryEl.textContent = `${list.length} / ${state.tracks.length} 首歌曲`;
  }
  syncOnlineBatchDownloadButton();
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
      if (state.onlineProvider === "aggregate") {
        empty.textContent = state.aggRunning
          ? "正在并发查询已选音源，先返回先显示…"
          : "在上方输入关键词进行多源聚合流式搜索，或展开「音源」切换平台与公开/海外源";
      } else {
        const provSt = state.onlineStatus[state.onlineProvider];
        empty.textContent = !provSt && state.onlineStatusPending[state.onlineProvider]
          ? `正在检查「${PROVIDER_LABELS[state.onlineProvider]}」登录状态…`
          : provSt?.loggedIn
            ? `在上方搜索「${PROVIDER_LABELS[state.onlineProvider]}」歌曲，或点击上方歌单收听`
            : `在上方搜索「${PROVIDER_LABELS[state.onlineProvider]}」歌曲，或扫码登录后打开「我的歌单」`;
      }
    } else {
      empty.textContent = state.tracks.length
        ? "没有匹配的歌曲"
        : "曲库为空\n点击上方文件夹菜单添加目录，或直接拖入音乐文件开始听歌";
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
      void selectTrack(t.id, true, list, inferCurrentViewQueueSource());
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
    badge.title = PROVIDER_LABELS[t.source] || t.source || "";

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

    if (t.source === "local") {
      const q = formatAudioQuality(t);
      if (q) {
        const qEl = document.createElement("span");
        qEl.className = `track-quality-badge is-${q.tier}`;
        qEl.textContent = q.label;
        qEl.title = q.title;
        row.appendChild(qEl);
      }
    }

    row.append(badge, dur);

    if (isOnlineSource(t.source)) {
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "dl-btn";
      dl.title = "下载到本地曲库";
      dl.setAttribute("aria-label", "下载到本地曲库");
      dl.innerHTML = DL_ICON_SVG;
      dl.addEventListener("click", (e) => {
        e.stopPropagation();
        void enqueueDownloadTracks([t]);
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

  if (
    state.activeTab === "online" &&
    state.onlineProvider !== "aggregate" &&
    !state.importedPlaylist &&
    !state.activePlaylistId &&
    state.onlineSearchQuery &&
    list.length > 0 &&
    (state.onlineSearchPage > 1 || state.onlineSearchHasMore)
  ) {
    const pager = document.createElement("div");
    pager.className = "search-pagination";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "pill-btn search-page-btn";
    prevBtn.textContent = "上一页";
    prevBtn.disabled = state.onlineSearchPage <= 1;
    prevBtn.addEventListener("click", () => void runOnlineSearch(state.onlineSearchPage - 1));

    const info = document.createElement("span");
    info.className = "search-page-info";
    info.textContent = `第 ${state.onlineSearchPage} 页`;

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "pill-btn search-page-btn";
    nextBtn.textContent = "下一页";
    nextBtn.disabled = !state.onlineSearchHasMore;
    nextBtn.addEventListener("click", () => void runOnlineSearch(state.onlineSearchPage + 1));

    pager.append(prevBtn, info, nextBtn);
    trackListEl.appendChild(pager);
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
  if (dlState.stage === "queued") return "排队中…";
  if (dlState.stage === "resolving") return "解析中…";
  if (dlState.stage === "tagging" || dlState.stage === "saving") return "写入标签…";
  const speed = formatSpeed(dlState.speed_bps);
  if (dlState.total > 0 && dlState.percent != null) {
    return `${dlState.percent}% · ${fmtBytes(dlState.loaded)} / ${fmtBytes(dlState.total)}${speed ? ` · ${speed}` : ""}`;
  }
  if (dlState.loaded > 0) return `已下载 ${fmtBytes(dlState.loaded)}${speed ? ` · ${speed}` : ""}`;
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
    btn.title =
      dlState?.status === "failed"
        ? `上次失败：${dlState.error || "未知错误"}（点击重新入队）`
        : dlState?.status === "cancelled"
          ? "已取消（点击重新入队）"
          : "加入下载队列";
  }
}

function updateDownloadRowUI(trackId) {
  for (const row of trackListEl.children) {
    if (row.dataset?.trackId === trackId) {
      syncRowDownloadUI(row, state.downloads[trackId]);
    }
  }
}

let storageModalResolver = null;
let storageDraftDir = "";

function effectiveStorageDir() {
  return state.storageDir || state.defaultStorageDir || "";
}

function openImmersivePanel(tab = "cover") {
  setDrawerOpen(false);
  const tryOpen = () => {
    const fn = frame?.contentWindow?.__YOYO_OPEN_PANEL__;
    if (typeof fn === "function") {
      fn(tab);
      return true;
    }
    return false;
  };
  if (tryOpen()) return;
  let attempts = 0;
  const timer = setInterval(() => {
    attempts += 1;
    if (tryOpen() || attempts >= 30) clearInterval(timer);
  }, 100);
}

function openStorageDirModal({ onboarding = false } = {}) {
  const modal = $("storage-modal");
  if (!modal) return Promise.resolve(true);
  storageDraftDir = effectiveStorageDir();
  $("storage-modal-title").textContent = onboarding
    ? (state.tracks.length ? "设置统一音乐存储目录" : "欢迎使用 YoYO Music")
    : "设置音乐保存目录";
  $("storage-path-text").textContent = storageDraftDir || "默认目录";
  $("storage-path-text").title = storageDraftDir || "默认目录";
  $("btn-storage-skip").textContent = onboarding ? "稍后设置" : "取消";
  const gotoBtn = $("btn-storage-goto-settings");
  const confirmBtn = $("btn-storage-confirm");
  if (gotoBtn) gotoBtn.hidden = !onboarding;
  if (confirmBtn) {
    confirmBtn.classList.toggle("primary", !onboarding);
    confirmBtn.textContent = onboarding ? "直接确认" : "确认使用";
  }
  modal.hidden = false;
  return new Promise((resolve) => {
    storageModalResolver = resolve;
  });
}

function closeStorageDirModal(confirmed) {
  const modal = $("storage-modal");
  if (modal) modal.hidden = true;
  if (storageModalResolver) {
    const r = storageModalResolver;
    storageModalResolver = null;
    r(Boolean(confirmed));
  }
}

async function ensureStorageDirReady() {
  if (state.storageDir) return true;
  let prompted = false;
  try {
    prompted = localStorage.getItem(STORAGE_PROMPTED_KEY) === "1";
  } catch {}
  if (prompted) return true;
  const ok = await openStorageDirModal({ onboarding: false });
  return ok;
}

let previewModalResolver = null;

function askPreviewConfirm({ mode = "download", title = "", message = "" }) {
  const modal = $("preview-confirm-modal");
  if (!modal) return Promise.resolve("cancel");
  $("preview-modal-title").textContent = title ? `试听版提示 · ${title}` : "检测到试听版";
  $("preview-modal-desc").textContent = message || "当前音源仅获取到试听版，是否仍要下载？";
  const actions = $("preview-modal-actions");
  actions.innerHTML = "";

  const makeBtn = (label, cls, value) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `pill-btn${cls ? ` ${cls}` : ""}`;
    b.textContent = label;
    b.addEventListener("click", () => closePreviewConfirmModal(value));
    actions.appendChild(b);
  };

  makeBtn("取消", "", "cancel");
  if (mode === "like") {
    makeBtn("仅在线收藏", "primary", "online_only");
    makeBtn("仍下载试听版", "", "download");
  } else {
    makeBtn("仍要下载", "primary", "download");
  }

  modal.hidden = false;
  return new Promise((resolve) => {
    previewModalResolver = resolve;
  });
}

function closePreviewConfirmModal(choice = "cancel") {
  const modal = $("preview-confirm-modal");
  if (modal) modal.hidden = true;
  if (previewModalResolver) {
    const r = previewModalResolver;
    previewModalResolver = null;
    r(choice);
  }
}

async function downloadOnlineTrack(track, { subdir = "", allowPreview = false, likeOnDone = false } = {}) {
  const cur = state.downloads[track.id];
  if (cur?.status === "downloading") return;
  if (!likeOnDone && cur?.status === "done") return;

  if (!allowPreview) {
    const ready = await ensureStorageDirReady();
    if (!ready && !state.storageDir && !state.defaultStorageDir) return;
  }

  state.downloads[track.id] = {
    status: "downloading",
    stage: "resolving",
    loaded: 0,
    total: null,
    percent: null,
    _legacy: true,
  };
  updateDownloadRowUI(track.id);
  if (likeOnDone) {
    showToast(`正在保存到「我的收藏」：${track.title}`);
  }

  try {
    const res = await fetch(`/api/library/tracks/${encodeURIComponent(track.id)}/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        quality: track.source === "lxmusic" ? state.lxQuality : undefined,
        subdir: subdir || undefined,
        allow_preview: Boolean(allowPreview),
        like_on_done: Boolean(likeOnDone),
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    let doneRes = null;
    let previewPrompt = null;
    const handleEvent = (ev) => {
      if (!ev || typeof ev !== "object") return;
      if (ev.type === "progress") {
        state.downloads[track.id] = {
          status: "downloading",
          stage: ev.stage || "downloading",
          loaded: ev.loaded || 0,
          total: ev.total ?? null,
          percent: ev.percent ?? null,
          _legacy: true,
        };
        updateDownloadRowUI(track.id);
      } else if (ev.type === "preview_confirm") {
        previewPrompt = ev;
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

    if (previewPrompt) {
      delete state.downloads[track.id];
      projectDownloadsFromQueue();
      const choice = await askPreviewConfirm({
        mode: likeOnDone ? "like" : "download",
        title: track.title,
        message: previewPrompt.message,
      });
      if (choice === "download") {
        await downloadOnlineTrack(track, { subdir, allowPreview: true, likeOnDone });
      } else if (choice === "online_only" && likeOnDone) {
        await toggleLikeApiOnly(track.id);
        showToast(`已仅在线收藏：${track.title}`);
      }
      return;
    }

    if (!doneRes) throw new Error("下载连接意外中断");

    state.downloads[track.id] = { status: "done" };
    updateDownloadRowUI(track.id);
    if (doneRes.state) {
      applyLibraryState(doneRes.state);
    } else if (doneRes.track && !state.tracks.some((x) => x.id === doneRes.track.id)) {
      state.tracks.push(doneRes.track);
    }
    if (doneRes.track) {
      replaceTrackInQueue(track.id, doneRes.track);
    }
    if (likeOnDone) {
      const onlineMatch = state.onlineTracks.find((x) => x.id === track.id);
      if (onlineMatch) onlineMatch.liked = true;
      trackListEl.querySelectorAll(".track-row").forEach((row) => {
        if (row.dataset.trackId !== track.id) return;
        const btn = row.querySelector(".like-btn");
        if (btn) {
          btn.classList.add("liked");
          btn.textContent = "♥";
        }
      });
      showToast(`已收藏并保存到「${doneRes.subdir || "我的收藏"}」`);
    } else {
      showToast(`已下载到「${doneRes.subdir || "在线下载"}」`);
    }
  } catch (err) {
    delete state.downloads[track.id];
    projectDownloadsFromQueue();
    if (likeOnDone) {
      // 网络下载失败时兜底保留在线收藏，不丢用户红心
      try {
        await toggleLikeApiOnly(track.id);
        showToast(`本地保存失败（${err.message || err}），已先为你在线收藏`, true);
        return;
      } catch {}
    }
    showToast(`下载失败：${err.message || err}`, true);
  }
}

function updateLxUI() {
  const qSel = $("lx-quality-select");
  if (qSel && qSel.value !== state.lxQuality) {
    qSel.value = state.lxQuality;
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
  if (supported.length && state.lxPlatform !== "all" && !supported.includes(state.lxPlatform)) {
    const pick = ["wy", "tx", "kg", "kw", "mg"].find((p) => supported.includes(p));
    if (pick) state.lxPlatform = pick;
  }
  document.querySelectorAll(".lx-plat-btn").forEach((btn) => {
    const p = btn.dataset.plat || "";
    btn.classList.toggle("active", p === state.lxPlatform);
    btn.disabled = p !== "all" && supported.length > 0 && !supported.includes(p);
  });
  const alert = state.lxStatus?.updateAlert;
  if (alert?.log && state.lxStatus?.activeId) {
    const alertKey = `${state.lxStatus.activeId}|${alert.log}`;
    if (alertKey !== shownLxAlertKey) {
      shownLxAlertKey = alertKey;
      const hint = alert.updateUrl ? `${alert.log}（${alert.updateUrl}）` : alert.log;
      showToast(`音源脚本提示：${hint}`, true);
    }
  }
  updateLxSummary();
}

function updateLxSummary() {
  const el = $("lx-summary-label");
  if (!el) return;
  const script = state.lxStatus?.activeScript;
  const ver = script?.version ? (/^v/i.test(script.version) ? ` ${script.version}` : ` v${script.version}`) : "";
  const scriptText = script ? `${script.name}${ver}` : "未导入脚本";
  const dirText = effectiveStorageDir() || "默认目录";
  el.textContent = `${LX_PLAT_LABELS[state.lxPlatform] || "网易云"} · ${scriptText} · ${dirText}`;
}

const ONLINE_STATUS_TTL_MS = 90_000;
const ONLINE_PLAYLIST_REFRESH_COOLDOWN_MS = 5_000;
const onlineStatusInFlight = {};
const onlinePlaylistRefreshedAt = {};

function getOnlineCache(provider) {
  if (!state.onlineCache[provider]) {
    state.onlineCache[provider] = {
      tracks: [],
      playlists: [],
      activePlaylistId: "",
      tracksByPlaylistId: {},
      searchQuery: "",
      searchPage: 1,
      searchHasMore: false,
    };
  }
  return state.onlineCache[provider];
}

function saveOnlineProviderCache(provider) {
  const c = getOnlineCache(provider);
  c.tracks = state.onlineTracks;
  c.playlists = state.onlinePlaylists;
  c.activePlaylistId = state.activePlaylistId;
  c.searchQuery = state.onlineSearchQuery;
  c.searchPage = state.onlineSearchPage;
  c.searchHasMore = state.onlineSearchHasMore;
}

function clearOnlineProviderCache(provider) {
  delete state.onlineCache[provider];
  delete state.onlineStatusCheckedAt[provider];
  delete onlinePlaylistRefreshedAt[provider];
}

function renderOnlinePlaylistChips(provider = state.onlineProvider) {
  const wrap = $("online-playlists");
  if (!wrap) return;
  wrap.innerHTML = "";
  for (const pl of state.onlinePlaylists) {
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
}

function syncOnlinePlaylistButton(loading = false) {
  const btn = $("btn-online-playlists");
  if (!btn) return;
  const provider = state.onlineProvider;
  const isRefresh = Boolean(state.onlineStatus[provider]?.loggedIn && state.onlinePlaylists.length);
  btn.classList.toggle("is-loading", loading);
  btn.disabled = loading;
  btn.textContent = loading ? (isRefresh ? "刷新中…" : "加载中…") : (isRefresh ? "刷新歌单" : "我的歌单");
}

function restoreOnlineProviderCache(provider) {
  const c = state.onlineCache[provider];
  state.onlineTracks = c ? c.tracks : [];
  state.onlinePlaylists = c ? c.playlists : [];
  state.activePlaylistId = c ? c.activePlaylistId : "";
  state.onlineSearchQuery = c ? c.searchQuery : "";
  state.onlineSearchPage = c ? c.searchPage : 1;
  state.onlineSearchHasMore = c ? c.searchHasMore : false;
  state.onlineLoadingText = "";
  syncOnlinePlaylistButton(false);
  renderOnlinePlaylistChips(provider);
}

function syncOnlineBatchDownloadButton() {
  const btn = $("btn-online-batch-download");
  if (!btn) return;
  const count = state.onlineTracks.filter((t) => isOnlineSource(t.source)).length;
  btn.disabled = count === 0;
  btn.textContent = count > 0 ? `批量下载 (${count})` : "批量下载";
}

function getAllAggregateSourceIds() {
  return [
    ...NATIVE_AGG_SOURCES.map((s) => s.id),
    ...state.publicSources.map((s) => s.id),
  ];
}

function initAggregateSelectedSources() {
  const known = new Set(getAllAggregateSourceIds());
  let saved = null;
  try {
    const raw = localStorage.getItem(AGG_SOURCES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) saved = parsed;
    }
  } catch {}
  if (saved) {
    state.aggSelectedSources = saved.filter((id) => typeof id === "string" && known.has(id));
  } else {
    state.aggSelectedSources = [
      ...NATIVE_AGG_SOURCES.map((s) => s.id),
      ...state.publicSources.filter((s) => s.defaultEnabled).map((s) => s.id),
    ];
  }
}

function persistAggregateSelectedSources() {
  try {
    localStorage.setItem(AGG_SOURCES_KEY, JSON.stringify(state.aggSelectedSources));
  } catch {}
}

function renderAggregateSourceControls() {
  const nativeWrap = $("agg-native-sources");
  const publicWrap = $("agg-public-sources");
  if (!nativeWrap || !publicWrap) return;
  const selected = new Set(state.aggSelectedSources);
  const renderGroup = (container, items) => {
    container.innerHTML = "";
    for (const item of items) {
      const label = document.createElement("label");
      const checked = selected.has(item.id);
      label.className = `agg-src-chip${checked ? " checked" : ""}`;
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = item.id;
      cb.checked = checked;
      cb.addEventListener("change", () => {
        const next = new Set(state.aggSelectedSources);
        if (cb.checked) next.add(item.id);
        else next.delete(item.id);
        state.aggSelectedSources = getAllAggregateSourceIds().filter((id) => next.has(id));
        label.classList.toggle("checked", cb.checked);
        persistAggregateSelectedSources();
        updateAggregateSummary();
      });
      const text = document.createElement("span");
      text.textContent = item.id === "archive" ? `${item.label} (默认关)` : item.label;
      label.append(cb, text);
      container.appendChild(label);
    }
  };
  renderGroup(nativeWrap, NATIVE_AGG_SOURCES);
  renderGroup(publicWrap, state.publicSources);
  updateAggregateSummary();
}

function updateAggregateSummary() {
  const el = $("agg-summary-label");
  const stopBtn = $("btn-agg-stop");
  const statusRow = $("agg-status-row");
  if (stopBtn) stopBtn.hidden = !state.aggRunning;
  const entries = Object.entries(state.aggStatusMap);
  if (el) {
    if (!entries.length) {
      el.textContent = `聚合搜索 · 已选 ${state.aggSelectedSources.length} 源`;
    } else {
      const okCount = entries.filter(([, v]) => v.state === "ok").length;
      const errCount = entries.filter(([, v]) => v.state === "error" || v.state === "timeout").length;
      const doneCount = okCount + errCount;
      el.textContent = state.aggRunning
        ? `搜索中 ${doneCount}/${entries.length} 源 · ${state.onlineTracks.length} 首`
        : `已完成 ${okCount}/${entries.length} 源 · ${state.onlineTracks.length} 首${errCount ? `（失败 ${errCount}）` : ""}`;
    }
  }
  if (statusRow) {
    statusRow.hidden = !entries.length;
    statusRow.innerHTML = "";
    for (const [source, st] of entries) {
      const chip = document.createElement("span");
      chip.className = `agg-status-chip is-${st.state}`;
      const name = PROVIDER_SHORT[source] ? (st.label || PROVIDER_LABELS[source] || source) : source;
      if (st.state === "pending") {
        chip.textContent = `${name} …`;
      } else if (st.state === "ok") {
        chip.textContent = `${name} ${st.count}`;
        chip.title = `${st.label || source} · ${st.count} 首 · ${st.elapsedMs || 0}ms`;
      } else if (st.state === "timeout") {
        chip.textContent = `${name} 超时`;
        chip.title = st.error || "请求超时";
      } else {
        chip.textContent = `${name} 失败`;
        chip.title = st.error || "请求失败";
      }
      statusRow.appendChild(chip);
    }
  }
}

function closeAggregateSearchStream({ markPendingFailed = false } = {}) {
  if (aggEventSource) {
    aggEventSource.close();
    aggEventSource = null;
  }
  if (state.aggRunning) {
    state.aggRunning = false;
    if (markPendingFailed) {
      for (const st of Object.values(state.aggStatusMap)) {
        if (st.state === "pending") {
          st.state = "error";
          st.error = "已中断";
        }
      }
    }
    updateAggregateSummary();
  }
}

function renderImportedPlaylistBar() {
  const bar = $("imported-playlist-bar");
  if (!bar) return;
  const pl = state.importedPlaylist;
  if (!pl) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $("imported-playlist-title").textContent = pl.title || "导入歌单";
  $("imported-playlist-meta").textContent = `${PROVIDER_LABELS[pl.provider] || pl.provider} · ${pl.tracks.length} 首（免登录导入）`;
}

function clearImportedPlaylist() {
  if (!state.importedPlaylist) return;
  state.importedPlaylist = null;
  renderImportedPlaylistBar();
}

async function importOnlinePlaylist() {
  const input = $("playlist-import-input");
  const btn = $("btn-playlist-import");
  const url = input?.value.trim() || "";
  if (!url) {
    showToast("请粘贴网易云 / QQ / 酷我歌单链接", true);
    return;
  }
  closeAggregateSearchStream();
  onlineSearchSeq += 1;
  onlinePlaylistSeq += 1;
  onlineTrackLoadSeq += 1;
  await withBusy(btn, async () => {
    try {
      const res = await apiJson("/api/online/playlist/import", {
        method: "POST",
        body: JSON.stringify({ url }),
      });
      const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
      const tracks = (Array.isArray(res.tracks) ? res.tracks : []).map((t) => ({
        ...t,
        liked: likedIds.has(t.id),
      }));
      state.activePlaylistId = "";
      resetOnlineSearchPaging();
      state.onlineLoadingText = "";
      state.importedPlaylist = {
        provider: res.provider || "",
        playlistId: res.playlistId || "",
        title: res.title || "导入歌单",
        cover_url: res.cover_url || "",
        count: tracks.length,
        tracks,
      };
      state.onlineTracks = tracks;
      $("online-playlists")?.querySelectorAll(".folder-chip.active").forEach((c) => c.classList.remove("active"));
      renderImportedPlaylistBar();
      renderTracks();
      trackListEl.scrollTop = 0;
      if (input) input.value = "";
      showToast(`已导入歌单「${state.importedPlaylist.title}」（${tracks.length} 首）`);
    } catch (err) {
      showToast(`导入歌单失败：${err.message}`, true);
    }
  });
}

async function loadPublicSettings() {
  try {
    const res = await apiJson("/api/online/public/settings");
    if (typeof res.public_mirror_enabled === "boolean") {
      state.publicMirrorEnabled = res.public_mirror_enabled;
    }
    if (Array.isArray(res.public_sources) && res.public_sources.length) {
      state.publicSources = res.public_sources;
      PUBLIC_SOURCE_IDS.clear();
      for (const s of res.public_sources) {
        if (!s?.id) continue;
        PUBLIC_SOURCE_IDS.add(s.id);
        if (s.label) PROVIDER_LABELS[s.id] = s.label;
      }
    }
  } catch {}
  const toggle = $("public-mirror-toggle");
  if (toggle) toggle.checked = state.publicMirrorEnabled;
  initAggregateSelectedSources();
  renderAggregateSourceControls();
}

async function togglePublicMirror(enabled) {
  const toggle = $("public-mirror-toggle");
  try {
    const res = await apiJson("/api/online/public/settings", {
      method: "POST",
      body: JSON.stringify({ public_mirror_enabled: Boolean(enabled) }),
    });
    state.publicMirrorEnabled = Boolean(res.public_mirror_enabled);
    if (toggle) toggle.checked = state.publicMirrorEnabled;
    showToast(state.publicMirrorEnabled ? "已开启公开无损镜像兜底" : "已关闭公开无损镜像兜底");
  } catch (err) {
    if (toggle) toggle.checked = state.publicMirrorEnabled;
    showToast(`保存镜像开关失败：${err.message}`, true);
  }
}

function downloadStatusText(status) {
  switch (status) {
    case "queued": return "排队中";
    case "resolving": return "解析中";
    case "downloading": return "下载中";
    case "tagging": return "写入标签";
    case "done": return "已完成";
    case "failed": return "失败";
    case "cancelled": return "已取消";
    default: return status || "未知";
  }
}

function scheduleLibraryRefreshFromDownloads() {
  if (dlLibraryRefreshTimer) clearTimeout(dlLibraryRefreshTimer);
  dlLibraryRefreshTimer = setTimeout(async () => {
    dlLibraryRefreshTimer = 0;
    try {
      const data = await apiJson("/api/library/state");
      applyLibraryState(data);
    } catch {}
  }, 400);
}

function projectDownloadsFromQueue() {
  const next = {};
  for (const [id, entry] of Object.entries(state.downloads)) {
    if (entry?._legacy) next[id] = entry;
  }
  for (let i = state.downloadQueue.recent.length - 1; i >= 0; i -= 1) {
    const job = state.downloadQueue.recent[i];
    if (!job?.track_id || next[job.track_id]?._legacy) continue;
    next[job.track_id] = {
      status: job.status,
      error: job.error || null,
      path: job.path || null,
      jobId: job.id,
    };
  }
  for (const job of state.downloadQueue.active) {
    if (!job?.track_id || next[job.track_id]?._legacy) continue;
    next[job.track_id] = {
      status: "downloading",
      stage: job.status,
      loaded: job.loaded || 0,
      total: job.total ?? null,
      percent: job.percent ?? null,
      speed_bps: job.speed_bps || 0,
      jobId: job.id,
    };
  }
  state.downloads = next;
  for (const row of trackListEl.children) {
    const tid = row.dataset?.trackId;
    if (tid) syncRowDownloadUI(row, state.downloads[tid]);
  }
}

function renderDownloadQueue() {
  const active = state.downloadQueue.active;
  const recent = state.downloadQueue.recent;
  const badge = $("dl-queue-badge");
  const trigger = $("btn-open-dl-queue");
  const summary = $("dl-queue-summary");
  const body = $("dl-queue-body");
  if (badge) {
    badge.hidden = active.length === 0;
    badge.textContent = String(active.length);
  }
  if (trigger) trigger.classList.toggle("has-active", active.length > 0);
  if (summary) summary.textContent = `进行中 ${active.length} · 最近 ${recent.length}`;
  if (!body) return;
  body.innerHTML = "";
  if (!active.length && !recent.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "下载队列为空\n点击歌曲右侧下载按钮或「批量下载」加入任务";
    empty.style.whiteSpace = "pre-line";
    body.appendChild(empty);
    return;
  }
  const makeCard = (job, isActive) => {
    const card = document.createElement("div");
    card.className = "dl-job-card";
    const top = document.createElement("div");
    top.className = "dl-job-top";
    const main = document.createElement("div");
    main.className = "dl-job-main";
    const title = document.createElement("div");
    title.className = "dl-job-title";
    title.textContent = job.title || job.track_id;
    const sub = document.createElement("div");
    sub.className = "dl-job-sub";
    const parts = [job.artist || "", job.actual_quality || "", job.actual_provider ? (PROVIDER_LABELS[job.actual_provider] || job.actual_provider) : (PROVIDER_LABELS[job.source] || job.source || "")];
    sub.textContent = parts.filter(Boolean).join(" · ");
    main.append(title, sub);

    const actions = document.createElement("div");
    actions.className = "dl-job-actions";
    const pill = document.createElement("span");
    pill.className = `dl-job-status ${isActive ? "is-active" : `is-${job.status}`}`;
    pill.textContent = downloadStatusText(job.status);
    actions.appendChild(pill);
    if (isActive) {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "pill-btn compact-pill danger";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => void cancelDownloadJob(job.id));
      actions.appendChild(cancelBtn);
    } else if (job.status === "failed" || job.status === "cancelled") {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "pill-btn compact-pill primary";
      retryBtn.textContent = "重试";
      retryBtn.addEventListener("click", () => void retryDownloadJob(job.id));
      actions.appendChild(retryBtn);
    }
    top.append(main, actions);
    card.appendChild(top);

    if (isActive) {
      const prog = document.createElement("div");
      prog.className = "dl-progress";
      const bar = document.createElement("div");
      bar.className = "dl-progress-bar";
      const fill = document.createElement("div");
      fill.className = "dl-progress-fill";
      if (job.percent != null) {
        fill.style.width = `${job.percent}%`;
      } else {
        fill.classList.add("indeterminate");
      }
      bar.appendChild(fill);
      const txt = document.createElement("span");
      txt.className = "dl-progress-text";
      txt.textContent = formatDownloadLabel({
        stage: job.status,
        loaded: job.loaded || 0,
        total: job.total ?? null,
        percent: job.percent ?? null,
        speed_bps: job.speed_bps || 0,
      });
      prog.append(bar, txt);
      card.appendChild(prog);
    } else if (job.error) {
      const errEl = document.createElement("div");
      errEl.className = "dl-job-error";
      errEl.textContent = job.error;
      card.appendChild(errEl);
    } else if (job.path) {
      const pathEl = document.createElement("div");
      pathEl.className = "dl-job-path";
      pathEl.textContent = job.path;
      pathEl.title = job.path;
      card.appendChild(pathEl);
    }
    return card;
  };
  if (active.length) {
    const lbl = document.createElement("div");
    lbl.className = "dl-queue-section-label";
    lbl.textContent = `进行中 (${active.length})`;
    body.appendChild(lbl);
    for (const job of active) body.appendChild(makeCard(job, true));
  }
  if (recent.length) {
    const lbl = document.createElement("div");
    lbl.className = "dl-queue-section-label";
    lbl.textContent = `最近记录 (${recent.length})`;
    body.appendChild(lbl);
    for (const job of recent) body.appendChild(makeCard(job, false));
  }
}

function applyDownloadSnapshot(snap) {
  state.downloadQueue.active = Array.isArray(snap?.active) ? snap.active : [];
  state.downloadQueue.recent = Array.isArray(snap?.recent) ? snap.recent : [];
  projectDownloadsFromQueue();
  renderDownloadQueue();
}

function applyDownloadJobEvent(job) {
  if (!job?.id) return;
  const isActive = DOWNLOAD_ACTIVE_STATUSES.has(job.status);
  state.downloadQueue.active = state.downloadQueue.active.filter((j) => j.id !== job.id);
  state.downloadQueue.recent = state.downloadQueue.recent.filter((j) => j.id !== job.id);
  if (isActive) {
    state.downloadQueue.active.push(job);
    state.downloadQueue.active.sort((a, b) => (a.created_at_ms || 0) - (b.created_at_ms || 0));
  } else {
    state.downloadQueue.recent.unshift(job);
    if (state.downloadQueue.recent.length > 30) {
      state.downloadQueue.recent = state.downloadQueue.recent.slice(0, 30);
    }
    if (job.status === "done") scheduleLibraryRefreshFromDownloads();
  }
  projectDownloadsFromQueue();
  renderDownloadQueue();
}

async function loadDownloadSnapshot() {
  try {
    const snap = await apiJson("/api/downloads");
    applyDownloadSnapshot(snap);
  } catch {}
}

function connectDownloadEvents() {
  if (dlEventSource) {
    dlEventSource.close();
    dlEventSource = null;
  }
  try {
    const es = new EventSource("/api/downloads/events");
    dlEventSource = es;
    es.addEventListener("snapshot", (e) => {
      try { applyDownloadSnapshot(JSON.parse(e.data)); } catch {}
    });
    es.addEventListener("job", (e) => {
      try { applyDownloadJobEvent(JSON.parse(e.data)); } catch {}
    });
  } catch {}
}

function setDownloadQueueOpen(open) {
  state.dlQueueOpen = Boolean(open);
  const panel = $("download-queue-panel");
  const trigger = $("btn-open-dl-queue");
  if (panel) panel.hidden = !state.dlQueueOpen;
  if (trigger) trigger.setAttribute("aria-expanded", String(state.dlQueueOpen));
  if (state.dlQueueOpen) renderDownloadQueue();
}

async function enqueueDownloadTracks(tracks, { subdir = "", allowPreview = false } = {}) {
  const seen = new Set();
  const list = [];
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (!t?.id || !isOnlineSource(t.source) || seen.has(t.id)) continue;
    seen.add(t.id);
    list.push(t);
  }
  if (!list.length) {
    showToast("没有可下载的在线歌曲");
    return;
  }
  if (!allowPreview) {
    const ready = await ensureStorageDirReady();
    if (!ready && !state.storageDir && !state.defaultStorageDir) return;
  }
  let enqueued = 0;
  let skipped = 0;
  try {
    for (let i = 0; i < list.length; i += DOWNLOAD_BATCH_SIZE) {
      const chunk = list.slice(i, i + DOWNLOAD_BATCH_SIZE);
      const res = await apiJson("/api/downloads", {
        method: "POST",
        body: JSON.stringify({
          items: chunk.map((t) => ({ id: t.id })),
          quality: state.lxQuality || undefined,
          subdir: subdir || undefined,
          allow_preview: Boolean(allowPreview),
        }),
      });
      const jobs = Array.isArray(res.jobs) ? res.jobs : [];
      enqueued += jobs.length;
      skipped += Array.isArray(res.skipped) ? res.skipped.length : 0;
      for (const job of jobs) applyDownloadJobEvent(job);
    }
    if (list.length > 1) setDownloadQueueOpen(true);
    const suffix = skipped ? `（跳过 ${skipped} 首）` : "";
    showToast(`已加入下载队列 ${enqueued} 首${suffix}`);
  } catch (err) {
    showToast(`加入下载队列失败：${err.message}`, true);
  }
}

async function cancelDownloadJob(jobId) {
  try {
    const res = await apiJson(`/api/downloads/${encodeURIComponent(jobId)}`, { method: "DELETE" });
    if (res.job) applyDownloadJobEvent(res.job);
    showToast("已取消下载任务");
  } catch (err) {
    showToast(`取消失败：${err.message}`, true);
  }
}

async function retryDownloadJob(jobId) {
  try {
    const res = await apiJson(`/api/downloads/${encodeURIComponent(jobId)}/retry`, { method: "POST" });
    if (res.job) applyDownloadJobEvent(res.job);
    showToast("已重新加入下载队列");
  } catch (err) {
    showToast(`重试失败：${err.message}`, true);
  }
}

function runAggregateSearch() {
  const q = $("online-search-input").value.trim();
  if (!q) return;
  if (!state.aggSelectedSources.length) {
    showToast("请至少勾选一个搜索音源", true);
    return;
  }
  closeAggregateSearchStream();
  clearImportedPlaylist();
  const seq = ++aggSearchSeq;
  onlineSearchSeq += 1;
  onlineTrackLoadSeq += 1;
  state.activePlaylistId = "";
  resetOnlineSearchPaging();
  state.onlineSearchQuery = q;
  state.onlineLoadingText = "";
  state.onlineTracks = [];
  state.aggStatusMap = {};
  for (const src of state.aggSelectedSources) {
    state.aggStatusMap[src] = { state: "pending", label: PROVIDER_LABELS[src] || src };
  }
  state.aggRunning = true;
  updateAggregateSummary();
  renderTracks();

  const url = `/api/online/search/stream?q=${encodeURIComponent(q)}&sources=${encodeURIComponent(state.aggSelectedSources.join(","))}&limit=20`;
  const es = new EventSource(url);
  aggEventSource = es;
  const seenIds = new Set();
  const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
  let finished = false;

  es.addEventListener("start", () => {
    if (seq !== aggSearchSeq) return;
    trackListEl.scrollTop = 0;
    updateAggregateSummary();
  });

  es.addEventListener("result", (e) => {
    if (seq !== aggSearchSeq) return;
    let payload;
    try { payload = JSON.parse(e.data); } catch { return; }
    state.aggStatusMap[payload.source] = {
      state: "ok",
      label: payload.label || PROVIDER_LABELS[payload.source] || payload.source,
      count: payload.count || 0,
      elapsedMs: payload.elapsedMs || 0,
    };
    const tracks = Array.isArray(payload.tracks) ? payload.tracks : [];
    for (const t of tracks) {
      if (!t?.id || seenIds.has(t.id)) continue;
      seenIds.add(t.id);
      state.onlineTracks.push({ ...t, liked: likedIds.has(t.id) });
    }
    updateAggregateSummary();
    renderTracks();
  });

  es.addEventListener("source_error", (e) => {
    if (seq !== aggSearchSeq) return;
    let payload;
    try { payload = JSON.parse(e.data); } catch { return; }
    state.aggStatusMap[payload.source] = {
      state: payload.timeout ? "timeout" : "error",
      label: payload.label || PROVIDER_LABELS[payload.source] || payload.source,
      error: payload.error || "请求失败",
      elapsedMs: payload.elapsedMs || 0,
    };
    updateAggregateSummary();
  });

  es.addEventListener("done", () => {
    if (seq !== aggSearchSeq) return;
    finished = true;
    closeAggregateSearchStream();
    if (!state.onlineTracks.length) showToast("未找到匹配歌曲");
  });

  es.onerror = () => {
    if (seq !== aggSearchSeq || finished) return;
    finished = true;
    closeAggregateSearchStream({ markPendingFailed: true });
    if (!state.onlineTracks.length) showToast("聚合搜索连接中断或无结果", true);
  };
}

function updateOnlineAccountUI() {
  const isLx = state.onlineProvider === "lxmusic";
  const isAgg = state.onlineProvider === "aggregate";
  $("online-account-row").hidden = isLx || isAgg;
  $("lx-panel").hidden = !isLx;
  const aggPanel = $("aggregate-panel");
  if (aggPanel) aggPanel.hidden = !isAgg;
  const qSel = $("lx-quality-select");
  if (qSel) qSel.hidden = !isLx && !isAgg;
  if (isLx) {
    updateLxUI();
    return;
  }
  if (isAgg) {
    renderAggregateSourceControls();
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
  } else if (!st && state.onlineStatusPending[state.onlineProvider]) {
    label.textContent = `${PROVIDER_LABELS[state.onlineProvider]}：检查中…`;
    if (vipBadge) vipBadge.hidden = true;
    loginBtn.textContent = "扫码登录";
    loginBtn.classList.remove("primary");
    plBtn.classList.remove("primary");
    logoutBtn.hidden = true;
  } else {
    label.textContent = `${PROVIDER_LABELS[state.onlineProvider]}：未登录`;
    if (vipBadge) vipBadge.hidden = true;
    loginBtn.textContent = "扫码登录";
    loginBtn.classList.add("primary");
    plBtn.classList.remove("primary");
    logoutBtn.hidden = true;
  }
  syncOnlinePlaylistButton(Boolean(plBtn?.classList.contains("is-loading")));
}

async function refreshOnlineStatus(provider = state.onlineProvider, { autoLoadPlaylists = true, force = false } = {}) {
  if (provider === "aggregate") {
    if (provider === state.onlineProvider) updateOnlineAccountUI();
    return;
  }
  if (provider === "lxmusic") {
    if (
      !force &&
      state.lxStatus?.scripts?.length &&
      Date.now() - (state.onlineStatusCheckedAt.lxmusic || 0) < ONLINE_STATUS_TTL_MS
    ) {
      if (provider === state.onlineProvider) updateOnlineAccountUI();
      return;
    }
    try {
      const res = await apiJson("/api/online/lxmusic/status");
      state.lxStatus = res;
      state.onlineStatusCheckedAt.lxmusic = Date.now();
    } catch (err) {
      showToast(`读取洛雪状态失败：${err.message}`);
    }
    if (provider === state.onlineProvider) updateOnlineAccountUI();
    return;
  }

  if (
    !force &&
    state.onlineStatus[provider]?.loggedIn &&
    Date.now() - (state.onlineStatusCheckedAt[provider] || 0) < ONLINE_STATUS_TTL_MS
  ) {
    if (state.activeTab === "online" && provider === state.onlineProvider) {
      updateOnlineAccountUI();
      if (autoLoadPlaylists && !state.onlinePlaylists.length && !state.onlineTracks.length) {
        void loadOnlinePlaylists({ autoSelectFirst: true, silentEmpty: true });
      }
    }
    return;
  }

  if (onlineStatusInFlight[provider]) {
    await onlineStatusInFlight[provider];
    return;
  }

  state.onlineStatusPending[provider] = true;
  if (!state.onlineStatus[provider] && provider === state.onlineProvider) {
    updateOnlineAccountUI();
    renderTracks();
  }

  const req = (async () => {
    try {
      const res = await apiJson(`/api/online/${provider}/status`);
      state.onlineStatus[provider] = res;
      state.onlineStatusCheckedAt[provider] = Date.now();
    } catch (err) {
      if (!state.onlineStatus[provider]?.loggedIn) {
        state.onlineStatus[provider] = { loggedIn: false, error: err.message };
      }
    } finally {
      delete state.onlineStatusPending[provider];
      delete onlineStatusInFlight[provider];
    }
  })();

  onlineStatusInFlight[provider] = req;
  await req;

  if (provider !== state.onlineProvider) return;
  updateOnlineAccountUI();
  if (state.activeTab === "online") {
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

function resetOnlineSearchPaging() {
  state.onlineSearchQuery = "";
  state.onlineSearchPage = 1;
  state.onlineSearchHasMore = false;
}

async function runOnlineSearch(targetPage = 1) {
  if (state.onlineProvider === "aggregate") {
    runAggregateSearch();
    return;
  }
  clearImportedPlaylist();
  const page = Math.max(1, Math.floor(Number(targetPage) || 1));
  const q = page === 1
    ? $("online-search-input").value.trim()
    : (state.onlineSearchQuery || $("online-search-input").value.trim());
  if (!q) return;
  const seq = ++onlineSearchSeq;
  onlineTrackLoadSeq += 1;
  const provider = state.onlineProvider;
  const platform = state.lxPlatform;
  const btn = $("btn-online-search");
  const prevTracks = state.onlineTracks;
  state.activePlaylistId = "";
  $("online-playlists").querySelectorAll(".folder-chip.active").forEach((c) => c.classList.remove("active"));
  await withBusy(btn, async () => {
    const label = provider === "lxmusic" ? (LX_PLAT_LABELS[platform] || PROVIDER_LABELS[provider]) : PROVIDER_LABELS[provider];
    state.onlineLoadingText = page > 1 ? `正在加载 ${label} 第 ${page} 页…` : `正在搜索 ${label}…`;
    renderTracks();
    try {
      const platQs = provider === "lxmusic" ? `&platform=${encodeURIComponent(platform)}` : "";
      const res = await apiJson(
        `/api/online/${provider}/search?q=${encodeURIComponent(q)}&limit=30&page=${page}${platQs}`
      );
      if (seq !== onlineSearchSeq) return;
      state.onlineLoadingText = "";
      const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
      const tracks = (Array.isArray(res.tracks) ? res.tracks : []).map((t) => ({
        ...t,
        liked: likedIds.has(t.id),
      }));
      if (page > 1 && !tracks.length) {
        state.onlineTracks = prevTracks;
        state.onlineSearchHasMore = false;
        renderTracks();
        showToast("已经是最后一页了");
        return;
      }
      state.onlineSearchQuery = q;
      state.onlineSearchPage = Number(res.page) || page;
      state.onlineSearchHasMore = Boolean(res.hasMore);
      state.onlineTracks = tracks;
      renderTracks();
      trackListEl.scrollTop = 0;
      if (!state.onlineTracks.length) showToast("未找到匹配歌曲");
    } catch (err) {
      if (seq !== onlineSearchSeq) return;
      if (page > 1) state.onlineTracks = prevTracks;
      state.onlineLoadingText = "";
      renderTracks();
      showToast(`搜索失败：${err.message}`, true);
    }
  });
}

async function selectOnlinePlaylist(pl, provider = state.onlineProvider, { force = false } = {}) {
  clearImportedPlaylist();
  const seq = ++onlineTrackLoadSeq;
  const pid = String(pl.id);
  state.activePlaylistId = pid;
  resetOnlineSearchPaging();
  try {
    localStorage.setItem(`yoyo_last_playlist_${provider}`, pid);
  } catch {}
  const wrap = $("online-playlists");
  const cachedTracks = !force ? state.onlineCache[provider]?.tracksByPlaylistId?.[pid] : null;
  if (Array.isArray(cachedTracks)) {
    wrap.querySelectorAll(".folder-chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.playlistId === pid);
      c.classList.remove("is-loading");
    });
    const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
    state.onlineTracks = cachedTracks.map((t) => ({ ...t, liked: likedIds.has(t.id) }));
    state.onlineLoadingText = "";
    saveOnlineProviderCache(provider);
    renderTracks();
    return;
  }
  wrap.querySelectorAll(".folder-chip").forEach((c) => {
    const isThis = c.dataset.playlistId === pid;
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
    const tracks = (Array.isArray(tr.tracks) ? tr.tracks : []).map((t) => ({
      ...t,
      liked: likedIds.has(t.id),
    }));
    state.onlineTracks = tracks;
    getOnlineCache(provider).tracksByPlaylistId[pid] = tracks;
    saveOnlineProviderCache(provider);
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

async function loadOnlinePlaylists({ autoSelectFirst = false, silentEmpty = false, force = false, manual = false } = {}) {
  const provider = state.onlineProvider;
  if (provider === "lxmusic") return;
  if (manual && state.onlinePlaylists.length) {
    const last = onlinePlaylistRefreshedAt[provider] || 0;
    if (Date.now() - last < ONLINE_PLAYLIST_REFRESH_COOLDOWN_MS) {
      showToast("刚刚已刷新，请稍后再试");
      return;
    }
  }
  const wrap = $("online-playlists");
  const seq = ++onlinePlaylistSeq;
  syncOnlinePlaylistButton(true);
  if (!state.onlineTracks.length) {
    state.onlineLoadingText = `正在加载「${PROVIDER_LABELS[provider]}」歌单…`;
    renderTracks();
  }
  try {
    const res = await apiJson(`/api/online/${provider}/playlists`);
    if (seq !== onlinePlaylistSeq || provider !== state.onlineProvider) return;
    const list = Array.isArray(res.playlists) ? res.playlists : [];
    if (force) getOnlineCache(provider).tracksByPlaylistId = {};
    if (manual) onlinePlaylistRefreshedAt[provider] = Date.now();
    state.onlinePlaylists = list;
    saveOnlineProviderCache(provider);
    renderOnlinePlaylistChips(provider);
    syncOnlinePlaylistButton(true);
    if (!list.length) {
      wrap.innerHTML = "";
      state.onlineLoadingText = "";
      renderTracks();
      if (!silentEmpty) showToast("暂无歌单（请先扫码登录）");
      return;
    }
    if (autoSelectFirst) {
      let savedId = state.activePlaylistId || "";
      if (!savedId) {
        try {
          savedId = localStorage.getItem(`yoyo_last_playlist_${provider}`) || "";
        } catch {}
      }
      const target = list.find((p) => String(p.id) === savedId) || list[0];
      if (target) {
        void selectOnlinePlaylist(target, provider, { force });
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
    if (seq === onlinePlaylistSeq && provider === state.onlineProvider) {
      syncOnlinePlaylistButton(false);
    }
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
          clearOnlineProviderCache(provider);
          if (provider === state.onlineProvider) {
            state.onlinePlaylists = [];
            state.onlineTracks = [];
            state.activePlaylistId = "";
          }
          await refreshOnlineStatus(provider, { autoLoadPlaylists: false, force: true });
          if (state.onlineStatus[provider]?.loggedIn) {
            void loadOnlinePlaylists({ autoSelectFirst: true, force: true });
          }
          return;
        }
        if (chk.status === "failed") {
          qrPollTimer = 0;
          const waitHint = chk.retryAfterMs > 0
            ? `（请等待 ${Math.ceil(chk.retryAfterMs / 1000)} 秒后重试）`
            : "";
          statusEl.textContent = chk.message || "登录失败，请刷新重试";
          setOverlay(`${chk.message || "登录失败"}${waitHint}`, true);
          return;
        }
        if (chk.status === "expired") {
          qrPollTimer = 0;
          const waitHint = chk.retryAfterMs > 0
            ? `（请等待 ${Math.ceil(chk.retryAfterMs / 1000)} 秒后重试）`
            : "";
          setOverlay(`二维码已过期${waitHint}`, true);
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
  const isLiked = tab === "liked";
  $("online-panel").hidden = !isOnline;
  navPanel.hidden = !isNav;
  $("local-toolbar").hidden = isOnline || isNav || isLiked;
  const likedToolbar = $("liked-toolbar");
  if (likedToolbar) likedToolbar.hidden = !isLiked;
  closeFolderDropdown();
  if (isLiked) {
    const likedSearch = $("liked-search-input");
    if (likedSearch && likedSearch.value !== state.searchQuery) {
      likedSearch.value = state.searchQuery;
    }
    renderLikedFilters();
  } else {
    const mainSearch = $("search-input");
    if (mainSearch && mainSearch.value !== state.searchQuery) {
      mainSearch.value = state.searchQuery;
    }
    renderFolders();
  }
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
        updateOnlineAccountUI();
        void refreshOnlineStatus();
      }
      renderTracks();
    });
  });

  document.querySelectorAll(".provider-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextProvider = btn.dataset.provider || "kugou";
      if (nextProvider === state.onlineProvider && !state.importedPlaylist) return;
      document.querySelectorAll(".provider-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      closeAggregateSearchStream();
      clearImportedPlaylist();
      saveOnlineProviderCache(state.onlineProvider);
      onlineSearchSeq++;
      onlinePlaylistSeq++;
      onlineTrackLoadSeq++;
      state.onlineProvider = nextProvider;
      restoreOnlineProviderCache(nextProvider);
      updateOnlineAccountUI();
      renderTracks();
      void refreshOnlineStatus(nextProvider);
    });
  });

  $("btn-online-search").addEventListener("click", () => void runOnlineSearch(1));
  $("online-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runOnlineSearch(1);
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
        resetOnlineSearchPaging();
        state.onlineTracks = [];
        renderTracks();
        void runOnlineSearch(1);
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
      resetOnlineSearchPaging();
      state.onlineTracks = [];
      renderTracks();
      if ($("online-search-input").value.trim()) {
        void runOnlineSearch(1);
      }
    });
  });
  $("lx-quality-select").addEventListener("change", (e) => {
    state.lxQuality = e.target.value || "320k";
    localStorage.setItem("yoyo_lx_quality", state.lxQuality);
  });

  const likedSearchInput = $("liked-search-input");
  if (likedSearchInput) {
    likedSearchInput.addEventListener("input", (e) => {
      const val = e.target.value;
      const mainSearch = $("search-input");
      if (mainSearch) mainSearch.value = val;
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        state.searchQuery = val;
        renderTracks();
      }, 150);
    });
  }
  $("btn-liked-play")?.addEventListener("click", () => {
    const list = getFilteredTracks();
    if (!list.length) return showToast("当前收藏列表为空");
    void selectTrack(list[0].id, true, list, { type: "liked", value: "", label: "我的收藏" });
  });
  $("btn-liked-storage")?.addEventListener("click", () => {
    void openStorageDirModal({ onboarding: false });
  });

  $("btn-storage-pick")?.addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return showToast("请在桌面端窗口中选择目录");
    const folder = await invoke("pick_folder");
    if (!folder) return;
    storageDraftDir = folder;
    $("storage-path-text").textContent = folder;
    $("storage-path-text").title = folder;
  });
  $("btn-storage-confirm")?.addEventListener("click", async () => {
    try {
      const targetPath = storageDraftDir || state.defaultStorageDir || "";
      const data = await apiJson("/api/library/storage-dir", {
        method: "POST",
        body: JSON.stringify({ path: targetPath || null }),
      });
      applyLibraryState(data);
      try {
        localStorage.setItem(STORAGE_PROMPTED_KEY, "1");
      } catch {}
      notifySubscribers();
      closeStorageDirModal(true);
      showToast(`音乐保存目录已设为：${effectiveStorageDir()}`);
    } catch (err) {
      showToast(`保存目录失败：${err.message}`, true);
    }
  });
  $("btn-storage-goto-settings")?.addEventListener("click", () => {
    closeStorageDirModal(false);
    openImmersivePanel("settings");
  });
  $("btn-storage-skip")?.addEventListener("click", () => closeStorageDirModal(false));
  $("btn-storage-close")?.addEventListener("click", () => closeStorageDirModal(false));
  $("storage-modal")?.addEventListener("click", (e) => {
    if (e.target === $("storage-modal")) closeStorageDirModal(false);
  });

  $("btn-preview-close")?.addEventListener("click", () => closePreviewConfirmModal("cancel"));
  $("preview-confirm-modal")?.addEventListener("click", (e) => {
    if (e.target === $("preview-confirm-modal")) closePreviewConfirmModal("cancel");
  });
  bindUpdateModalEvents();
  $("btn-online-login").addEventListener("click", () => void startQrLogin());
  $("btn-open-dl-queue")?.addEventListener("click", () => setDownloadQueueOpen(!state.dlQueueOpen));
  $("btn-close-dl-queue")?.addEventListener("click", () => setDownloadQueueOpen(false));
  $("public-mirror-toggle")?.addEventListener("change", (e) => void togglePublicMirror(e.target.checked));
  $("btn-online-batch-download")?.addEventListener("click", () => void enqueueDownloadTracks(state.onlineTracks));
  $("btn-playlist-import")?.addEventListener("click", () => void importOnlinePlaylist());
  $("playlist-import-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void importOnlinePlaylist();
  });
  $("btn-imported-play-all")?.addEventListener("click", () => {
    const pl = state.importedPlaylist;
    if (!pl?.tracks?.length) return;
    void selectTrack(pl.tracks[0].id, true, pl.tracks, { type: "online", value: "", label: pl.title || "导入歌单" });
  });
  $("btn-imported-download-all")?.addEventListener("click", () => {
    if (state.importedPlaylist?.tracks?.length) void enqueueDownloadTracks(state.importedPlaylist.tracks);
  });
  $("btn-imported-close")?.addEventListener("click", () => {
    clearImportedPlaylist();
    restoreOnlineProviderCache(state.onlineProvider);
    renderTracks();
  });
  $("btn-agg-stop")?.addEventListener("click", () => closeAggregateSearchStream({ markPendingFailed: true }));
  const aggToggle = $("btn-agg-config-toggle");
  const aggDrawer = $("agg-config-drawer");
  if (aggToggle && aggDrawer) {
    aggToggle.addEventListener("click", () => {
      const open = aggDrawer.hidden;
      aggDrawer.hidden = !open;
      aggToggle.setAttribute("aria-expanded", String(open));
      aggToggle.textContent = open ? "收起 ▴" : "音源 ▾";
    });
  }
  $("btn-online-playlists").addEventListener("click", () => {
    if ($("btn-online-playlists")?.disabled) return;
    void loadOnlinePlaylists({ autoSelectFirst: true, force: true, manual: true });
  });
  $("btn-online-logout").addEventListener("click", async () => {
    try {
      const provider = state.onlineProvider;
      await apiJson(`/api/online/${provider}/logout`, { method: "POST" });
      onlinePlaylistSeq++;
      onlineTrackLoadSeq++;
      clearOnlineProviderCache(provider);
      state.onlinePlaylists = [];
      state.onlineTracks = [];
      state.activePlaylistId = "";
      state.onlineLoadingText = "";
      $("online-playlists").innerHTML = "";
      await refreshOnlineStatus(provider, { autoLoadPlaylists: false, force: true });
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

  if (folderPickerBtn && folderDropdownMenu) {
    folderPickerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setFolderDropdownOpen(folderDropdownMenu.hidden);
    });
    folderDropdownMenu.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => closeFolderDropdown());
  }

  $("btn-add-folder").addEventListener("click", async () => {
    closeFolderDropdown();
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
    closeFolderDropdown();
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
    if (handleVolumeArrowKey(e)) return;
    if (e.key !== "Escape") return;
    if (isContextMenuOpen()) {
      closeContextMenu();
      return;
    }
    if (!$("qr-modal").hidden) {
      stopQrLogin();
      return;
    }
    if (!$("preview-confirm-modal").hidden) {
      closePreviewConfirmModal("cancel");
      return;
    }
    if (!$("storage-modal").hidden) {
      closeStorageDirModal(false);
      return;
    }
    if (!$("update-modal").hidden) {
      closeUpdateModal();
      return;
    }
    if (!$("lx-settings-modal").hidden) {
      $("lx-settings-modal").hidden = true;
      return;
    }
    if (folderDropdownMenu && !folderDropdownMenu.hidden) {
      closeFolderDropdown();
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
        stopResolveStatusWatch({ hideToast: true });
        consecutivePlayErrors = 0;
        lastFailedTrackId = "";
        retriedTrackId = "";
        const tr = currentTrack();
        if (tr && tr.source === "lxmusic") {
          const infoKey = `${tr.id}|${state.lxQuality || ""}`;
          if (announcedAudioInfoKey !== infoKey) {
            announcedAudioInfoKey = infoKey;
            const qParam = state.lxQuality ? `?quality=${encodeURIComponent(state.lxQuality)}` : "";
            apiJson(`/api/library/tracks/${encodeURIComponent(tr.id)}/audio-info${qParam}`)
              .then((info) => {
                if (!info?.cached || state.selectedTrackId !== tr.id) return;
                const actualQ = String(info.quality || "");
                const reqQ = String(state.lxQuality || "");
                const platName = LX_PLAT_LABELS[info.platform] || info.platform || "";
                if (info.backupScript) {
                  showToast(`已切换备用脚本「${info.backupScript}」${actualQ ? ` · ${actualQ}` : ""}`);
                } else if (info.fallback && platName) {
                  showToast(`已跨源切换至 ${platName}${actualQ ? ` · ${actualQ}` : ""}`);
                } else if (actualQ && reqQ && actualQ !== reqQ) {
                  showToast(`当前仅可用 ${actualQ}，已自动降级`);
                }
              })
              .catch(() => {});
          }
        }
        clearTimeout(prefetchTimer);
        if (state.loopMode !== "one" && state.loopMode !== "shuffle") {
          prefetchTimer = setTimeout(() => {
            const cur = currentTrack();
            if (!cur || audio.paused) return;
            const pool = state.queue.length ? state.queue : state.tracks;
            if (pool.length <= 1) return;
            const idx = pool.findIndex((t) => t.id === cur.id);
            const next = pool[(idx + 1) % pool.length];
            if (!next || next.id === cur.id || !isOnlineSource(next.source)) return;
            const pKey = `${next.id}|${next.source === "lxmusic" ? (state.lxQuality || "") : ""}`;
            if (prefetchedNextKey === pKey) return;
            prefetchedNextKey = pKey;
            const qs = next.source === "lxmusic" && state.lxQuality
              ? `?quality=${encodeURIComponent(state.lxQuality)}`
              : "";
            fetch(`/api/library/tracks/${encodeURIComponent(next.id)}/prefetch${qs}`, { method: "POST" }).catch(() => {});
          }, 3000);
        }
      }
      if (ev === "pause") {
        stopResolveStatusWatch({ hideToast: true });
        clearTimeout(prefetchTimer);
        prefetchTimer = 0;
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

  audio.addEventListener("error", async () => {
    const code = audio.error?.code;
    const tr = currentTrack();
    if (tr && isOnlineSource(tr.source) && retriedTrackId !== tr.id) {
      retriedTrackId = tr.id;
      const resumeSec = Number.isFinite(audio.currentTime) && audio.currentTime > 1 ? audio.currentTime : 0;
      showToast(resumeSec > 0 ? "音源链接过期，正在刷新并续播…" : "音源链接失效，正在刷新重试…");
      if (resumeSec > 0) {
        const onMeta = () => {
          if (currentTrack()?.id !== tr.id) return;
          const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : resumeSec + 1;
          try {
            audio.currentTime = Math.min(resumeSec, Math.max(0, dur - 0.5));
          } catch {}
        };
        audio.addEventListener("loadedmetadata", onMeta, { once: true });
      }
      audio.src = audioUrlFor(tr, true);
      audio.load();
      audio.play().catch(() => {});
      startResolveStatusWatch(tr);
      return;
    }
    stopResolveStatusWatch({ hideToast: false });
    let detail = "";
    if (tr && isOnlineSource(tr.source)) {
      try {
        const res = await apiJson(`/api/library/tracks/${encodeURIComponent(tr.id)}/audio-error`);
        detail = typeof res?.error === "string" ? res.error.trim() : "";
      } catch {}
    }
    if (tr && state.selectedTrackId !== tr.id) return;
    const msg =
      detail ||
      (tr?.source === "local" && (code === 4 || code === 2)
        ? "本地音频文件可能已移动、删除或格式不受支持，可点击「重新扫描」更新曲库"
        : code === 2
        ? "网络错误，音频加载失败"
        : code === 3
        ? "音频解码失败"
        : code === 4
        ? "不支持的音频格式或音源不可用（可能需要登录/VIP）"
        : "音频播放失败");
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
    void listen("library-updated", async () => {
      try {
        applyLibraryState(await apiJson("/api/library/state"));
      } catch {}
    });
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

  const fxToggle = $("btn-fx-toggle");
  const fxPanel = $("fx-panel");
  if (fxToggle && fxPanel) {
    fxToggle.addEventListener("click", () => {
      const open = fxPanel.hidden;
      fxPanel.hidden = !open;
      fxToggle.setAttribute("aria-expanded", String(open));
      fxToggle.textContent = open ? "音效 ▴" : "音效 ▾";
    });
  }
  const fxPreset = $("fx-preset-select");
  if (fxPreset) {
    fxPreset.addEventListener("change", () => {
      const val = fxPreset.value;
      const p = AUDIO_FX_PRESETS[val] || customFxPresets.find((item) => item.id === val);
      if (p) {
        setAudioEffects({
          enabled: p.enabled,
          gains: p.gains,
          bassBoost: p.bassBoost,
          spatialWidth: p.spatialWidth,
          reverbMix: p.reverbMix,
          effects: p.effects,
        });
      }
    });
  }
  const fxEnabledBtn = $("btn-fx-enabled");
  if (fxEnabledBtn) {
    fxEnabledBtn.addEventListener("click", () => setAudioEffects({ enabled: !eqEnabled }));
  }
  const fxNightBtn = $("btn-fx-night");
  if (fxNightBtn) {
    fxNightBtn.addEventListener("click", () => setAudioEffects({ nightMode: !nightMode }));
  }
  const fxBassRange = $("fx-bass-range");
  if (fxBassRange) {
    fxBassRange.addEventListener("input", () => {
      const val = Number(fxBassRange.value) || 0;
      // 拖动低音滑块时自动开启均衡器，避免用户调完以为没生效。
      setAudioEffects({ enabled: val > 0 ? true : eqEnabled, bassBoost: val });
    });
  }
  const fxSpatialRange = $("fx-spatial-range");
  if (fxSpatialRange) {
    fxSpatialRange.addEventListener("input", () => {
      const val = Number(fxSpatialRange.value) || 0;
      setAudioEffects({ enabled: val > 0 ? true : eqEnabled, spatialWidth: val });
    });
  }
  const fxReverbRange = $("fx-reverb-range");
  if (fxReverbRange) {
    fxReverbRange.addEventListener("input", () => {
      const val = Number(fxReverbRange.value) || 0;
      setAudioEffects({ enabled: val > 0 ? true : eqEnabled, reverbMix: val });
    });
  }
  const fxReset = $("btn-fx-reset");
  if (fxReset) {
    fxReset.addEventListener("click", () => {
      resetAudioEffects();
      showToast("音效已重置为原声");
    });
  }
  syncAudioFxUi();
}

const VISUALIZER_MODES = [
  { mode: MATRIX_ORACLE_MODE, label: "甲骨矩阵", sub: "Matrix" },
  { mode: LETTERPRESS_MODE, label: "活字印刷", sub: "Letterpress" },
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

function readStoredTrackOffsetMs(trackId) {
  if (!trackId) return 0;
  try {
    const map = JSON.parse(localStorage.getItem("yoyo_folia_lyric_offset_by_track_v1") || "{}");
    const v = Number(map?.[trackId]);
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

function getCustomVisualizerSnapshot() {
  const t = currentTrack();
  const trackId = t ? t.id : "";
  const folia = frame?.contentWindow?.__YOYO_FOLIA_LYRICS__;
  const useFolia = Boolean(folia && folia.trackId === trackId && Array.isArray(folia.lines));
  const offsetMs = useFolia ? (Number(folia.offsetMs) || 0) : readStoredTrackOffsetMs(trackId);
  const currentTime = useFolia && typeof folia.getCurrentTime === "function"
    ? folia.getCurrentTime()
    : Math.max(0, Number(audio.currentTime || 0) + offsetMs / 1000);
  const lyrics = useFolia && folia.lines.length ? folia.lines : state.parsedLyrics;
  const hasWordTimings = useFolia
    ? Boolean(folia.isWordByWord)
    : lyrics.some((line) => Array.isArray(line?.words) && line.words.length > 0);
  return {
    trackId,
    title: t ? t.title : "YoYO Music",
    artist: t ? formatTrackArtist(t) : "",
    coverUrl: t ? coverUrlFor(t) : FALLBACK_COVER,
    currentTime,
    offsetMs,
    paused: audio.paused || audio.ended,
    energy: getAudioEnergy(),
    lyrics,
    currentLineIndex: useFolia && folia.lines.length && Number.isInteger(folia.currentLineIndex)
      ? folia.currentLineIndex
      : undefined,
    isWordByWord: hasWordTimings,
    isDaylight: useFolia && typeof folia.isDaylight === "boolean" ? folia.isDaylight : undefined,
    showTranslation: useFolia
      ? (folia.showSubtitleTranslation !== false && !folia.hideTranslationSubtitle)
      : true,
    subtitleContentMode: useFolia ? (folia.subtitleContentMode || "translation") : "translation",
    tlyrics: state.parsedTLyrics,
    rlyrics: state.parsedRLyrics,
  };
}

const CUSTOM_VISUALIZERS = {
  [MATRIX_ORACLE_MODE]: createMatrixOracleVisualizer(getCustomVisualizerSnapshot),
  [LETTERPRESS_MODE]: createLetterpressVisualizer(getCustomVisualizerSnapshot),
};

let customVisualizerMode = (() => {
  try {
    const saved = localStorage.getItem(CUSTOM_VIS_MODE_KEY) || "";
    return Object.prototype.hasOwnProperty.call(CUSTOM_VISUALIZERS, saved) ? saved : "";
  } catch {
    return "";
  }
})();
let syncingFoliaMode = false;

function setFoliaStageHidden(doc, hidden) {
  if (!doc?.documentElement) return;
  if (hidden) {
    if (!doc.getElementById("yoyo-custom-vis-guard") && doc.head) {
      const style = doc.createElement("style");
      style.id = "yoyo-custom-vis-guard";
      style.textContent =
        'html[data-yoyo-custom-vis="1"] [data-yoyo-folia-stage="1"]{visibility:hidden!important;pointer-events:none!important;}';
      doc.head.appendChild(style);
    }
    doc.documentElement.dataset.yoyoCustomVis = "1";
  } else {
    delete doc.documentElement.dataset.yoyoCustomVis;
  }
}

function stopAllCustomVisualizers(exceptMode = "") {
  for (const [key, vis] of Object.entries(CUSTOM_VISUALIZERS)) {
    if (key !== exceptMode) vis.stop();
  }
  if (!exceptMode) {
    setFoliaStageHidden(frame?.contentDocument, false);
  }
}

function setFoliaModeQuietly(mode) {
  try {
    const store = frame.contentWindow?.__YOYO_VIS_STORE__;
    const st = store?.getState?.();
    if (!st || typeof st.handleSetVisualizerMode !== "function" || st.visualizerMode === mode) return;
    syncingFoliaMode = true;
    try {
      st.handleSetVisualizerMode(mode);
    } finally {
      syncingFoliaMode = false;
    }
  } catch {}
}

function syncCustomVisualizer() {
  const active = CUSTOM_VISUALIZERS[customVisualizerMode];
  stopAllCustomVisualizers(customVisualizerMode);
  if (active) {
    setFoliaModeQuietly("still");
    if (frame.contentDocument?.body) {
      setFoliaStageHidden(frame.contentDocument, true);
      active.start(frame.contentDocument);
    }
  }
}

function getCurrentVisualizerMode() {
  if (CUSTOM_VISUALIZERS[customVisualizerMode]) return customVisualizerMode;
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

  if (CUSTOM_VISUALIZERS[mode]) {
    customVisualizerMode = mode;
    try {
      localStorage.setItem(CUSTOM_VIS_MODE_KEY, mode);
    } catch {}
    syncCustomVisualizer();
    showToast(`歌词样式：${label}`);
    return;
  }

  if (customVisualizerMode) {
    customVisualizerMode = "";
    try {
      localStorage.removeItem(CUSTOM_VIS_MODE_KEY);
    } catch {}
    stopAllCustomVisualizers();
  }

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
        void selectTrack(track.id, true, list, inferCurrentViewQueueSource());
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
    ...(isOnlineSource(track.source)
      ? [
          isDownloading && dlState?.jobId
            ? {
                label: "取消下载",
                danger: true,
                onSelect: () => void cancelDownloadJob(dlState.jobId),
              }
            : {
                label: isDownloading ? "正在下载…" : "加入下载队列",
                disabled: Boolean(isDownloading),
                onSelect: () => void enqueueDownloadTracks([track]),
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
  const bindStoreSubscription = () => {
    const store = win.__YOYO_VIS_STORE__;
    if (!store || store.__yoyoSubbed || typeof store.subscribe !== "function") return;
    store.__yoyoSubbed = true;
    store.subscribe((next, prev) => {
      if (
        !syncingFoliaMode &&
        customVisualizerMode &&
        next?.visualizerMode &&
        next.visualizerMode !== prev?.visualizerMode
      ) {
        customVisualizerMode = "";
        try {
          localStorage.removeItem(CUSTOM_VIS_MODE_KEY);
        } catch {}
        stopAllCustomVisualizers();
      }
    });
    if (CUSTOM_VISUALIZERS[customVisualizerMode]) {
      syncCustomVisualizer();
    }
  };
  win.addEventListener("yoyo-vis-store-ready", bindStoreSubscription);

  const storeLink = doc.querySelector('link[rel="modulepreload"][href*="useVisualizerSettingsStore-"]');
  if (storeLink) {
    const href = storeLink.getAttribute("href");
    if (href) {
      const s = doc.createElement("script");
      s.type = "module";
      s.textContent = `import * as m from ${JSON.stringify(href)}; const st = Object.values(m).find(v => typeof v === "function" && typeof v.getState === "function" && typeof v.getState()?.handleSetVisualizerMode === "function"); if (st) { window.__YOYO_VIS_STORE__ = st; window.dispatchEvent(new CustomEvent("yoyo-vis-store-ready")); }`;
      doc.head?.appendChild(s);
    }
  }
  bindStoreSubscription();
  if (CUSTOM_VISUALIZERS[customVisualizerMode]) {
    syncCustomVisualizer();
  }

  doc.addEventListener("pointerdown", () => {
    if (isContextMenuOpen()) closeContextMenu();
  });

  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isContextMenuOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
      return;
    }
    handleVolumeArrowKey(e);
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

  const interactiveSelector =
    "button, a, input, textarea, select, label, [contenteditable='true'], [contenteditable=''], [role='button'], [role='link'], [role='slider'], [role='dialog'], [role='menu'], [role='menuitem'], [role='listbox'], [role='option'], [role='tab'], [role='switch'], [role='checkbox'], [role='radio']";
  const swipeSkipCanvasModes = new Set(["machi", "diorama"]);
  let swipeState = null;
  // Use duck-typed closest() because iframe events come from another realm.
  const isInteractiveTarget = (target) =>
    typeof target?.closest === "function" && Boolean(target.closest(interactiveSelector));

  doc.addEventListener("dblclick", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
      return;
    }
    if (state.drawerOpen || isBlockingOverlayOpen() || isInteractiveTarget(e.target)) return;
    togglePlay();
  });

  doc.addEventListener("pointerdown", (e) => {
    swipeState = null;
    swipeFx.cancel();
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
      return;
    }
    if (state.drawerOpen || isBlockingOverlayOpen() || isInteractiveTarget(e.target)) return;
    if (
      swipeSkipCanvasModes.has(getCurrentVisualizerMode()) &&
      typeof e.target?.closest === "function" &&
      e.target.closest("canvas")
    ) {
      return;
    }
    swipeState = { id: e.pointerId, x: e.clientX, y: e.clientY, engaged: false, ready: false };
  });

  doc.addEventListener("pointermove", (e) => {
    if (!swipeState || e.pointerId !== swipeState.id) return;
    if (state.drawerOpen || isBlockingOverlayOpen()) {
      swipeState = null;
      swipeFx.cancel();
      return;
    }
    const dx = e.clientX - swipeState.x;
    const dy = e.clientY - swipeState.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < SWIPE_DEADZONE || absX <= absY * SWIPE_RATIO) {
      swipeState.ready = false;
      swipeFx.hideLabel();
      return;
    }
    const delta = dx < 0 ? -1 : 1;
    const target = peekStepTrack(delta);
    if (!target) {
      swipeState.ready = false;
      swipeFx.hideLabel();
      return;
    }
    if (!swipeState.engaged) {
      swipeState.engaged = true;
      try {
        win.getSelection?.()?.removeAllRanges?.();
      } catch {}
    }
    const rect = frame.getBoundingClientRect();
    const hostX = rect.left + e.clientX;
    const hostY = rect.top + e.clientY;
    const isReady = absX >= SWIPE_TRIGGER;
    const progress = Math.min(1, Math.max(0, (absX - SWIPE_DEADZONE) / (SWIPE_TRIGGER - SWIPE_DEADZONE)));
    if (isReady && !swipeState.ready) {
      swipeFx.pulseReady(hostX, hostY);
    }
    swipeState.ready = isReady;
    swipeFx.update({ delta, ready: isReady, progress, hostX, hostY, track: target });
  });

  doc.addEventListener("pointercancel", () => {
    swipeState = null;
    swipeFx.cancel();
  });

  win.addEventListener("blur", () => {
    swipeState = null;
    swipeFx.cancel();
  });

  doc.addEventListener("pointerup", (e) => {
    if (!swipeState || e.pointerId !== swipeState.id) return;
    const start = swipeState;
    swipeState = null;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const delta = dx < 0 ? -1 : 1;
    const triggered =
      !e.defaultPrevented &&
      !state.drawerOpen &&
      !isBlockingOverlayOpen() &&
      Math.abs(dx) >= SWIPE_TRIGGER &&
      Math.abs(dx) > Math.abs(dy) * SWIPE_RATIO &&
      Boolean(peekStepTrack(delta));
    const rect = frame.getBoundingClientRect();
    swipeFx.release(rect.left + e.clientX, rect.top + e.clientY, triggered);
    if (!triggered) return;
    try {
      win.getSelection?.()?.removeAllRanges?.();
    } catch {}
    stepTrack(delta);
  });
}

const swipeFx = (() => {
  const ctx = swipeCanvasEl?.getContext?.("2d") || null;
  const TRAIL_LIFE = 460;
  const trail = [];
  const ripples = [];
  const sparks = [];
  let dragging = false;
  let ready = false;
  let daylight = false;
  let rafId = 0;
  let lastRippleTime = 0;
  let headX = 0;
  let headY = 0;
  let canvasW = 0;
  let canvasH = 0;
  let canvasDpr = 0;

  const readDaylight = () =>
    Boolean(frame?.contentWindow?.__YOYO_FOLIA_LYRICS__?.isDaylight);

  const syncCanvasSize = () => {
    if (!swipeCanvasEl || !ctx) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === canvasW && h === canvasH && dpr === canvasDpr) return;
    canvasW = w;
    canvasH = h;
    canvasDpr = dpr;
    swipeCanvasEl.width = Math.max(1, Math.floor(w * dpr));
    swipeCanvasEl.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const spawnRipple = (x, y, opts, now = performance.now()) => {
    ripples.push({
      x,
      y,
      r0: opts.r0,
      maxR: opts.maxR,
      squash: opts.squash ?? (0.36 + Math.random() * 0.09),
      alpha: opts.alpha,
      width: opts.width,
      born: now + (opts.delay || 0),
      life: opts.life,
      accent: Boolean(opts.accent),
    });
  };

  const spawnSpark = (x, y, vx, vy, opts = {}, now = performance.now()) => {
    if (sparks.length >= 44) return;
    sparks.push({
      x,
      y,
      vx,
      vy,
      r: opts.r ?? (0.8 + Math.random() * 1.1),
      alpha: opts.alpha ?? 0.72,
      born: now,
      life: opts.life ?? (420 + Math.random() * 280),
      twinkle: Boolean(opts.twinkle),
    });
  };

  const ensureLoop = () => {
    if (rafId || !ctx) return;
    rafId = requestAnimationFrame(tick);
  };

  const drawTrailPass = (widthBase, widthScale, alphaScale, rgb, now) => {
    for (let i = 1; i < trail.length; i++) {
      const p0 = trail[i - 1];
      const p1 = trail[i];
      const age = 1 - Math.min(1, Math.max(0, (now - p1.t) / TRAIL_LIFE));
      if (age <= 0) continue;
      const t = i / (trail.length - 1);
      const a = age * t * alphaScale;
      if (a <= 0.005) continue;
      const pPrev = trail[Math.max(0, i - 2)];
      const mx0 = (pPrev.x + p0.x) * 0.5;
      const my0 = (pPrev.y + p0.y) * 0.5;
      const mx1 = (p0.x + p1.x) * 0.5;
      const my1 = (p0.y + p1.y) * 0.5;
      ctx.beginPath();
      ctx.moveTo(mx0, my0);
      ctx.quadraticCurveTo(p0.x, p0.y, mx1, my1);
      ctx.strokeStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
      ctx.lineWidth = widthBase + widthScale * t;
      ctx.stroke();
    }
  };

  const tick = (now) => {
    rafId = 0;
    syncCanvasSize();
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvasW, canvasH);

    // While holding still, emit an occasional faint elliptical ripple on the water.
    if (dragging && now - lastRippleTime >= 1100) {
      lastRippleTime = now;
      spawnRipple(
        headX + (Math.random() - 0.5) * 14,
        headY + 14 + (Math.random() - 0.5) * 8,
        {
          r0: 6,
          maxR: ready ? 44 : 32,
          alpha: ready ? 0.34 : 0.22,
          width: 1.1,
          life: 1100,
          accent: ready,
        },
        now
      );
    }

    ctx.globalCompositeOperation = daylight ? "source-over" : "lighter";
    const baseRgb = daylight ? "44, 62, 88" : "220, 236, 255";
    const accentRgb = daylight ? "68, 114, 196" : "148, 198, 255";
    const coreRgb = daylight ? "38, 56, 82" : "255, 255, 255";

    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      if (now < rp.born) continue;
      const p = Math.max(0, (now - rp.born) / rp.life);
      if (p >= 1) {
        ripples.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - p, 3);
      const rx = Math.max(0.8, rp.r0 + (rp.maxR - rp.r0) * ease);
      const ry = Math.max(0.4, rx * rp.squash);
      const a = rp.alpha * (1 - p);
      const rgb = rp.accent ? accentRgb : baseRgb;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.35, rp.width * (1 - p * 0.65));
      ctx.stroke();
    }

    while (trail.length && now - trail[0].t > TRAIL_LIFE) {
      trail.shift();
    }
    if (trail.length >= 2) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const trailRgb = ready ? accentRgb : baseRgb;
      drawTrailPass(1.2, 7, daylight ? 0.08 : 0.14, trailRgb, now);
      drawTrailPass(0.8, 3.2, daylight ? 0.2 : 0.34, trailRgb, now);
      drawTrailPass(0.5, 1.6, daylight ? 0.62 : 0.85, coreRgb, now);
    }

    if (dragging) {
      const rgb = ready ? accentRgb : baseRgb;
      const haloR = ready ? 24 : 15;
      const grad = ctx.createRadialGradient(headX, headY, 0, headX, headY, haloR);
      grad.addColorStop(0, `rgba(${coreRgb}, ${ready ? 0.68 : 0.42})`);
      grad.addColorStop(0.38, `rgba(${rgb}, ${ready ? 0.3 : 0.18})`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.beginPath();
      ctx.arc(headX, headY, haloR, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(headX, headY, ready ? 3.2 : 2.3, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${coreRgb}, ${ready ? 0.96 : 0.82})`;
      ctx.fill();

      if (ready) {
        const s = 12;
        ctx.beginPath();
        ctx.moveTo(headX - s, headY);
        ctx.lineTo(headX + s, headY);
        ctx.moveTo(headX, headY - s);
        ctx.lineTo(headX, headY + s);
        ctx.strokeStyle = `rgba(${coreRgb}, 0.68)`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      const p = Math.max(0, (now - sp.born) / sp.life);
      if (p >= 1) {
        sparks.splice(i, 1);
        continue;
      }
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.vx *= 0.95;
      sp.vy *= 0.95;
      const flicker = sp.twinkle ? 0.55 + 0.45 * Math.sin(now * 0.02 + i * 2.1) : 1;
      const a = sp.alpha * (1 - p) * flicker;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, Math.max(0.35, sp.r * (1 - p * 0.4)), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${ready ? coreRgb : baseRgb}, ${a.toFixed(3)})`;
      ctx.fill();
    }

    ctx.globalCompositeOperation = "source-over";
    if (!dragging && !trail.length && !ripples.length && !sparks.length) {
      ctx.clearRect(0, 0, canvasW, canvasH);
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  const hideLabel = () => {
    dragging = false;
    ready = false;
    hideSwipeToast();
  };

  return {
    update({ delta, ready: isReady, hostX, hostY, track }) {
      daylight = readDaylight();
      dragging = true;
      ready = isReady;
      headX = hostX;
      headY = hostY;

      const action = isReady ? "松手跳转到" : "跳转到";
      const dirLabel = delta < 0 ? "上一首" : "下一首";
      const title = track?.title ? ` · ${track.title}` : "";
      showSwipeToast(`${action} ${dirLabel}${title}`, isReady);

      const now = performance.now();
      const prev = trail.length ? trail[trail.length - 1] : null;
      trail.push({ x: hostX, y: hostY, t: now, ready: isReady });
      if (trail.length > 32) trail.shift();

      if (prev) {
        const vx = hostX - prev.x;
        const vy = hostY - prev.y;
        const dist = Math.hypot(vx, vy);
        if (dist > 3 && Math.random() < 0.72) {
          const side = Math.random() < 0.5 ? -1 : 1;
          spawnSpark(
            hostX + (Math.random() - 0.5) * 14,
            hostY + side * (4 + Math.random() * 14),
            -vx * 0.05 + (Math.random() - 0.5) * 0.45,
            side * (0.12 + Math.random() * 0.28),
            { r: 0.7 + Math.random() * 1.1, alpha: 0.68, life: 420 + Math.random() * 320, twinkle: true },
            now
          );
        }
      }

      ensureLoop();
    },

    pulseReady(hostX, hostY) {
      const now = performance.now();
      lastRippleTime = now;
      spawnRipple(
        hostX,
        hostY + 14,
        {
          r0: 8,
          maxR: 62 + Math.random() * 18,
          squash: 0.38 + Math.random() * 0.06,
          alpha: 0.62,
          width: 1.5,
          life: 920,
          accent: true,
        },
        now
      );
      for (let i = 0; i < 6; i++) {
        const angle = (Math.PI * 2 * i) / 6 + Math.random() * 0.45;
        const speed = 0.65 + Math.random() * 0.85;
        spawnSpark(
          hostX,
          hostY,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed * 0.55,
          { r: 0.9 + Math.random() * 1.1, alpha: 0.8, life: 480 + Math.random() * 240, twinkle: true },
          now
        );
      }
      ensureLoop();
    },

    release(hostX, hostY, triggered) {
      hideLabel();
      if (triggered) {
        const now = performance.now();
        const count = 2 + (Math.random() < 0.5 ? 1 : 0);
        for (let i = 0; i < count; i++) {
          spawnRipple(
            hostX + (Math.random() - 0.5) * 18,
            hostY + 14 + (Math.random() - 0.5) * 10,
            {
              r0: 6 + i * 4,
              maxR: 72 + i * 24 + Math.random() * 18,
              squash: 0.36 + Math.random() * 0.08,
              alpha: 0.56 - i * 0.12,
              width: 1.45 - i * 0.2,
              delay: i * 110,
              life: 1050 + i * 140,
              accent: i === 0,
            },
            now
          );
        }
        for (let i = 0; i < 5; i++) {
          const angle = (Math.PI * 2 * i) / 5 + Math.random() * 0.5;
          const speed = 0.55 + Math.random() * 0.8;
          spawnSpark(
            hostX,
            hostY,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed * 0.5,
            { r: 0.8 + Math.random() * 1.0, alpha: 0.72, twinkle: true },
            now
          );
        }
        ensureLoop();
      }
    },

    hideLabel,

    cancel: hideLabel,
  };
})();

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
  window.addEventListener("blur", swipeFx.cancel);
  window.addEventListener("pointerup", swipeFx.cancel);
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
    let data = await apiJson("/api/library/state");
    // 兼容迁移旧版洛雪下载目录到全局存储根目录
    const legacyDir = localStorage.getItem("yoyo_download_dir") || "";
    if (!data.storage_dir && legacyDir) {
      try {
        data = await apiJson("/api/library/storage-dir", {
          method: "POST",
          body: JSON.stringify({ path: legacyDir }),
        });
        localStorage.removeItem("yoyo_download_dir");
        localStorage.setItem(STORAGE_PROMPTED_KEY, "1");
      } catch {}
    }
    applyLibraryState(data);
    if (!state.tracks.length) {
      setDrawerOpen(true);
    } else {
      let lastId = "";
      let lastSourceKey = "";
      try {
        lastId = localStorage.getItem(LAST_TRACK_KEY) || "";
        lastSourceKey = localStorage.getItem(LAST_QUEUE_SOURCE_KEY) || "";
      } catch {}
      let initSrc = lastSourceKey ? parseQueueSourceKey(lastSourceKey) : null;
      let initList = initSrc ? getTracksForQueueSource(initSrc) : [];
      if (!initList.length) {
        const lastTrack = state.tracks.find((t) => t.id === lastId);
        if (lastTrack?.source === "local" && lastTrack.folder_root) {
          initSrc = {
            type: "folder",
            value: lastTrack.folder_root,
            label: folderDisplayName(lastTrack.folder_root),
          };
        } else if (lastTrack?.source === "navidrome") {
          initSrc = { type: "navidrome", value: "", label: "Navidrome" };
        } else {
          initSrc = { type: "all_local", value: "", label: "全部本地" };
        }
        initList = getTracksForQueueSource(initSrc);
      }
      if (!initList.length) {
        initSrc = { type: "all", value: "", label: "全部曲库" };
        initList = state.tracks.slice();
      }
      const pick = initList.find((t) => t.id === lastId) || initList[0];
      if (pick) await selectTrack(pick.id, false, initList, initSrc);
    }
    // 首次进入轻量引导选择音乐保存目录（可跳过）
    let prompted = false;
    try {
      prompted = localStorage.getItem(STORAGE_PROMPTED_KEY) === "1";
    } catch {}
    if (!state.storageDir && !prompted) {
      void openStorageDirModal({ onboarding: true });
    }
    void loadPublicSettings();
    void loadDownloadSnapshot();
    connectDownloadEvents();
    void initAppUpdater();
  } catch (err) {
    showToast(`读取曲库失败：${err.message}`);
    setDrawerOpen(true);
  }
}

let updatePollTimer = null;
let updateAutoInstallTriggered = false;

function readAutoCheckUpdatePref() {
  try {
    return localStorage.getItem(UPDATE_AUTO_CHECK_KEY) !== "0";
  } catch {
    return true;
  }
}

function setAutoCheckUpdate(enabled) {
  state.autoCheckUpdate = Boolean(enabled);
  try {
    localStorage.setItem(UPDATE_AUTO_CHECK_KEY, state.autoCheckUpdate ? "1" : "0");
  } catch {}
  notifySubscribers();
}

function formatByteSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 MB";
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bps) {
  const n = Number(bps || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB/s`;
}

async function openExternalLink(url) {
  if (!url) return;
  const invoke = window.__TAURI__?.core?.invoke;
  if (invoke) {
    try {
      await invoke("open_external_url", { url });
      return;
    } catch {}
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function stopUpdatePolling() {
  if (updatePollTimer) {
    clearInterval(updatePollTimer);
    updatePollTimer = null;
  }
}

function renderUpdateDownloadState(dl) {
  state.updateDownload = dl || null;
  const wrap = $("update-progress-wrap");
  const stageEl = $("update-progress-stage");
  const pctEl = $("update-progress-pct");
  const fillEl = $("update-progress-fill");
  const bytesEl = $("update-progress-bytes");
  const speedEl = $("update-progress-speed");
  const errEl = $("update-error-text");
  const startBtn = $("btn-update-start");
  const cancelBtn = $("btn-update-cancel");
  const laterBtn = $("btn-update-later");
  const ignoreBtn = $("btn-update-ignore");

  if (!wrap || !dl || dl.stage === "idle") {
    if (wrap) wrap.hidden = true;
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = "";
    }
    if (cancelBtn) cancelBtn.hidden = true;
    if (laterBtn) laterBtn.hidden = false;
    if (ignoreBtn) ignoreBtn.hidden = false;
    if (startBtn) {
      startBtn.disabled = false;
      startBtn.textContent = "立即下载并安装";
    }
    return;
  }

  const active = dl.stage === "downloading" || dl.stage === "verifying";
  wrap.hidden = dl.stage === "cancelled";

  const pct = Math.max(0, Math.min(100, Number(dl.percent || 0)));
  if (pctEl) pctEl.textContent = `${pct.toFixed(1)}%`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (bytesEl) {
    const totalStr = dl.total_bytes > 0 ? formatByteSize(dl.total_bytes) : "--";
    bytesEl.textContent = `${formatByteSize(dl.downloaded_bytes)} / ${totalStr}`;
  }
  if (speedEl) speedEl.textContent = dl.stage === "downloading" ? formatSpeed(dl.speed_bps) : "";

  if (stageEl) {
    if (dl.stage === "downloading") {
      stageEl.textContent = dl.source_label ? `正在下载 · ${dl.source_label}` : "正在下载安装包...";
    } else if (dl.stage === "verifying") {
      stageEl.textContent = "下载完成，正在校验 SHA-256 完整性...";
    } else if (dl.stage === "ready") {
      stageEl.textContent = "签名与 SHA-256 校验通过，准备启动安装程序";
    } else if (dl.stage === "installing") {
      stageEl.textContent = dl.is_portable
        ? "校验通过，已在资源管理器中定位便携版压缩包"
        : "校验通过，已启动安装程序";
    } else if (dl.stage === "error") {
      stageEl.textContent = "下载或校验未完成";
    }
  }

  if (errEl) {
    const showErr = Boolean(dl.error) && (dl.stage === "error" || dl.stage === "cancelled");
    errEl.hidden = !showErr;
    errEl.textContent = showErr ? dl.error : "";
  }

  if (cancelBtn) cancelBtn.hidden = !active;
  if (laterBtn) laterBtn.hidden = active;
  if (ignoreBtn) ignoreBtn.hidden = active;

  if (startBtn) {
    if (active) {
      startBtn.disabled = true;
      startBtn.textContent = dl.stage === "verifying" ? "正在校验..." : "下载中...";
    } else if (dl.stage === "ready" || dl.stage === "installing") {
      startBtn.disabled = false;
      startBtn.textContent = dl.is_portable ? "打开压缩包所在目录" : "启动安装程序";
    } else {
      startBtn.disabled = false;
      startBtn.textContent = "重试下载并安装";
    }
  }
}

function openUpdateModal(info) {
  const modal = $("update-modal");
  if (!modal || !info) return;
  $("update-modal-title").textContent = `发现新版本 v${String(info.latest_version || "").replace(/^v/i, "")}`;
  $("update-version-badge").textContent = `当前 v${String(info.current_version || "").replace(/^v/i, "")}`;

  const metaParts = [];
  if (info.source_label) metaParts.push(`检查源：${info.source_label}`);
  if (info.signature_verified) {
    metaParts.push("Ed25519 签名已验证");
  } else if (!info.signature_configured) {
    metaParts.push("当前构建未内置签名公钥（仅支持浏览器手动下载）");
  }
  if (info.asset?.size) metaParts.push(`大小约 ${formatByteSize(info.asset.size)}`);
  $("update-meta").textContent = metaParts.join(" · ");

  const notes = String(info.notes || "").trim();
  $("update-notes").textContent = notes || "本次更新包含功能优化与问题修复。";

  const startBtn = $("btn-update-start");
  if (startBtn) {
    const canAutoDownload = Boolean(info.signature_verified && info.asset);
    startBtn.hidden = !canAutoDownload;
  }
  renderUpdateDownloadState(state.updateDownload);
  modal.hidden = false;
}

function closeUpdateModal() {
  const modal = $("update-modal");
  if (modal) modal.hidden = true;
}

async function triggerInstallReadyUpdate() {
  try {
    const res = await apiJson("/api/update/install", { method: "POST" });
    if (res.download) renderUpdateDownloadState(res.download);
    showToast(res.message || "已启动安装程序");
  } catch (err) {
    showToast(`启动安装程序失败：${err.message}`, true);
  }
}

function startUpdatePolling() {
  stopUpdatePolling();
  updatePollTimer = setInterval(async () => {
    try {
      const res = await apiJson("/api/update/status");
      const dl = res.download;
      if (!dl) return;
      renderUpdateDownloadState(dl);
      if (dl.stage === "ready") {
        stopUpdatePolling();
        if (!updateAutoInstallTriggered) {
          updateAutoInstallTriggered = true;
          void triggerInstallReadyUpdate();
        }
      } else if (dl.stage === "error" || dl.stage === "cancelled" || dl.stage === "installing") {
        stopUpdatePolling();
      }
    } catch {
      stopUpdatePolling();
    }
  }, 300);
}

async function startUpdateDownload() {
  if (state.updateDownload?.stage === "ready" || state.updateDownload?.stage === "installing") {
    await triggerInstallReadyUpdate();
    return;
  }
  updateAutoInstallTriggered = false;
  try {
    const res = await apiJson("/api/update/download", { method: "POST" });
    renderUpdateDownloadState(res.download);
    startUpdatePolling();
  } catch (err) {
    showToast(err.message || "启动下载失败", true);
  }
}

async function checkForUpdates({ manual = false } = {}) {
  if (state.updateChecking) return null;
  state.updateChecking = true;
  notifySubscribers();
  if (manual) showToast("正在检查更新...");
  try {
    const info = await apiJson("/api/update/check");
    state.appVersion = info.current_version || state.appVersion;
    state.updateInfo = info;
    try {
      localStorage.setItem(UPDATE_LAST_CHECK_KEY, String(Date.now()));
    } catch {}
    notifySubscribers();

    if (info.has_update) {
      let ignored = "";
      try {
        ignored = localStorage.getItem(UPDATE_IGNORED_VERSION_KEY) || "";
      } catch {}
      if (manual || ignored !== info.latest_version) {
        openUpdateModal(info);
      }
    } else if (manual) {
      showToast(`当前已是最新版本 v${String(info.current_version || "").replace(/^v/i, "")}`);
    }
    return info;
  } catch (err) {
    if (manual) {
      showToast(`检查更新失败：${err.message}`, true);
    }
    return null;
  } finally {
    state.updateChecking = false;
    notifySubscribers();
  }
}

function bindUpdateModalEvents() {
  $("btn-update-close")?.addEventListener("click", closeUpdateModal);
  $("btn-update-later")?.addEventListener("click", closeUpdateModal);
  $("update-modal")?.addEventListener("click", (e) => {
    if (e.target === $("update-modal")) closeUpdateModal();
  });
  $("btn-update-ignore")?.addEventListener("click", () => {
    const ver = state.updateInfo?.latest_version;
    if (ver) {
      try {
        localStorage.setItem(UPDATE_IGNORED_VERSION_KEY, ver);
      } catch {}
      showToast(`已忽略 v${ver} 更新提示`);
    }
    closeUpdateModal();
  });
  $("btn-update-browser")?.addEventListener("click", () => {
    const links = state.updateInfo?.fallback_download_urls || [];
    const target = links[0]?.url || state.updateInfo?.release_url;
    if (target) void openExternalLink(target);
  });
  $("btn-update-start")?.addEventListener("click", () => void startUpdateDownload());
  $("btn-update-cancel")?.addEventListener("click", async () => {
    stopUpdatePolling();
    try {
      const res = await apiJson("/api/update/cancel", { method: "POST" });
      renderUpdateDownloadState(res.download);
      showToast("已取消更新下载");
    } catch {}
  });
}

async function initAppUpdater() {
  state.autoCheckUpdate = readAutoCheckUpdatePref();
  try {
    const info = await apiJson("/api/update/info");
    if (info.current_version) state.appVersion = info.current_version;
    if (info.download) state.updateDownload = info.download;
    notifySubscribers();
  } catch {}

  if (!state.autoCheckUpdate) return;
  let lastCheck = 0;
  try {
    lastCheck = Number(localStorage.getItem(UPDATE_LAST_CHECK_KEY) || "0");
  } catch {}
  if (Date.now() - lastCheck < UPDATE_CHECK_COOLDOWN_MS) return;

  setTimeout(() => {
    // 避免与首次存储目录引导窗同时弹出
    if (!$("storage-modal")?.hidden) return;
    void checkForUpdates({ manual: false });
  }, 3000);
}

void init();
