// Peach Blossom Visualizer ("落英缤纷 · Peach — Lumiere Edition")
// Combines Day/Night minimalist peach-blossom watercolor paintings (auto-synced with Folia's
// 日光/暗色 toggle) with Lumiere-inspired ("绘光") volumetric Tyndall light beams, cached
// additive bloom/star-sparkle sprites, 5-line spatial depth, horizontal/vertical poetic
// choreography, curved per-character fly-in, and beam-lit drifting peach petals.

const CANVAS_ID = "yoyo-peach-blossom-canvas";
const DAY_BG_URL = "/assets/peach-day.jpg";
const NIGHT_BG_URL = "/assets/peach-night.jpg";

const SERIF_FONT_STACK =
  '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "Kaiti SC", "SimSun", Georgia, serif';

const PETAL_LAYERS = [
  // Far: tiny misty petals for airy "满天" depth
  { count: 26, sizeMin: 4.5, sizeMax: 7.5, speedX: [-36, -18], speedY: [16, 30], alphaMin: 0.22, alphaMax: 0.38 },
  // Mid: hero notched 3D-tumbling peach petals
  { count: 36, sizeMin: 9.5, sizeMax: 16.5, speedX: [-72, -38], speedY: [28, 58], alphaMin: 0.56, alphaMax: 0.88 },
  // Near: occasional larger soft foreground petals gliding along outer edges
  { count: 6, sizeMin: 21, sizeMax: 30, speedX: [-115, -72], speedY: [42, 78], alphaMin: 0.30, alphaMax: 0.50 },
];

const DAY_PETAL_PALETTE = [
  { fill: [246, 184, 198], back: [230, 152, 170], vein: "rgba(210, 118, 140, 0.34)" },
  { fill: [253, 222, 228], back: [240, 194, 206], vein: "rgba(222, 146, 164, 0.28)" },
  { fill: [238, 156, 176], back: [216, 126, 148], vein: "rgba(192, 94, 120, 0.36)" },
];

const NIGHT_PETAL_PALETTE = [
  { fill: [255, 208, 222], back: [222, 162, 184], vein: "rgba(255, 236, 242, 0.30)" },
  { fill: [255, 238, 244], back: [226, 194, 212], vein: "rgba(255, 248, 250, 0.24)" },
  { fill: [244, 176, 198], back: [200, 132, 160], vein: "rgba(255, 220, 232, 0.28)" },
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function easeOutCubic(t) {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

function mixRgb(a, b, t, alpha = 1) {
  const r = Math.round(lerp(a[0], b[0], t));
  const g = Math.round(lerp(a[1], b[1], t));
  const bl = Math.round(lerp(a[2], b[2], t));
  return alpha >= 1 ? `rgb(${r},${g},${bl})` : `rgba(${r},${g},${bl},${alpha.toFixed(3)})`;
}

function randRange(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

function seededNoise(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function splitGraphemes(text) {
  const s = String(text || "");
  if (!s) return [];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const seg = new Intl.Segmenter("zh", { granularity: "grapheme" });
    return Array.from(seg.segment(s), (item) => item.segment);
  }
  return Array.from(s);
}

export function wrapLyricLine(text, maxVisualUnits = 15) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chars = splitGraphemes(clean);
  const unitOf = (ch) => (/[\u0020-\u007e]/.test(ch) ? 0.56 : 1);
  const totalUnits = chars.reduce((acc, ch) => acc + unitOf(ch), 0);
  if (totalUnits <= maxVisualUnits) return [clean];

  const target = totalUnits / 2;
  let acc = 0;
  let bestIdx = Math.floor(chars.length / 2);
  let bestScore = Infinity;
  for (let i = 1; i < chars.length - 1; i++) {
    acc += unitOf(chars[i - 1]);
    const dist = Math.abs(acc - target);
    const ch = chars[i];
    const prev = chars[i - 1];
    const isBreak = ch === " " || /[，,。、；;！!？?·—\-]/.test(prev);
    const score = dist - (isBreak ? 1.5 : 0);
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  const left = chars.slice(0, bestIdx).join("").trim();
  const right = chars.slice(bestIdx).join("").trim();
  return [left, right].filter(Boolean);
}

function isMostlyCjk(text) {
  const s = String(text || "").replace(/\s+/g, "");
  if (!s) return false;
  const cjk = (s.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
  return cjk / s.length >= 0.55;
}

// Deterministic poetic orientation selector: alternates horizontal with graceful vertical columns
// for short/medium CJK lines (inspired by Lumiere's horizontal / vertical / crossed choreography).
export function pickLineOrientation(lineIdx, text, width, height) {
  const clean = String(text || "").trim();
  const len = splitGraphemes(clean).length;
  if (!clean || len < 3 || len > 11 || !isMostlyCjk(clean) || height < 420) {
    return "horizontal";
  }
  // Every ~3rd phrase switches to a poetic vertical column when aspect ratio allows.
  if (width >= 680 && lineIdx % 4 === 2) {
    return "vertical";
  }
  return "horizontal";
}

const INLINE_WORD_TIME_RE = /<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g;

function lineTextOf(item) {
  return String(item?.fullText ?? item?.text ?? "").replace(INLINE_WORD_TIME_RE, "").trim();
}

function buildCharTimings(words, lineStart) {
  if (!Array.isArray(words) || !words.length || !Number.isFinite(lineStart)) return null;
  const out = [];
  for (const w of words) {
    const wt = String(w?.text || "").replace(/\s+/g, "");
    if (!wt) continue;
    const s = Number.isFinite(w.startTime) ? Math.max(0, w.startTime - lineStart) : 0;
    const e = Number.isFinite(w.endTime) ? Math.max(s + 0.08, w.endTime - lineStart) : s + 0.28;
    const chars = splitGraphemes(wt);
    const step = (e - s) / Math.max(1, chars.length);
    for (let i = 0; i < chars.length; i += 1) {
      out.push({ start: s + i * step, end: s + (i + 1) * step });
    }
  }
  return out.length ? out : null;
}

export function computeLumiereCharProgress(elapsed, duration, charIndex, totalChars, wordTiming = null) {
  const n = Math.max(1, totalChars);
  let start;
  let span;
  if (wordTiming && Number.isFinite(wordTiming.start)) {
    start = wordTiming.start;
    span = Math.max(0.16, wordTiming.end - wordTiming.start);
  } else {
    const dur = Math.max(0.9, Number.isFinite(duration) ? duration : 3.6);
    const sweepDur = Math.max(0.65, dur * 0.84);
    const step = sweepDur / n;
    start = charIndex * step;
    span = Math.max(0.24, step * 1.75);
  }
  const lit = smoothstep((elapsed - start) / span);
  const sinceStart = elapsed - start;
  const pulse =
    sinceStart >= 0 && sinceStart < 0.72
      ? Math.exp(-sinceStart / 0.22) * Math.sin(Math.min(1, sinceStart / 0.11) * Math.PI * 0.5)
      : 0;
  // Curved fly-in gather per character right as the line enters.
  const flyDelay = charIndex * Math.min(0.038, 0.36 / n);
  const gather = easeOutCubic((elapsed - flyDelay + 0.12) / 0.58);
  return { lit, pulse: clamp(pulse, 0, 1), gather };
}

function lineTimeOf(item) {
  const v = item?.startTime ?? item?.t ?? item?.time;
  return Number.isFinite(v) ? v : NaN;
}

function lineEndOf(item, nextItem) {
  if (Number.isFinite(item?.endTime)) return item.endTime;
  const s = lineTimeOf(item);
  const ns = nextItem ? lineTimeOf(nextItem) : NaN;
  if (Number.isFinite(ns) && Number.isFinite(s)) return Math.max(s + 0.4, ns);
  return Number.isFinite(s) ? s + 4.2 : NaN;
}

export function findActiveLineIndex(lyrics, currentTime) {
  if (!Array.isArray(lyrics) || !lyrics.length) return -1;
  const now = Number(currentTime || 0) + 0.08;
  let lo = 0;
  let hi = lyrics.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineTimeOf(lyrics[mid]) <= now) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function findTranslation(tlyrics, lineTime) {
  if (!Array.isArray(tlyrics) || !tlyrics.length || !Number.isFinite(lineTime)) return "";
  let best = "";
  let bestDiff = 0.65;
  for (let i = 0; i < tlyrics.length; i++) {
    const diff = Math.abs(lineTimeOf(tlyrics[i]) - lineTime);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = lineTextOf(tlyrics[i]);
    }
  }
  return best;
}

function resolveSubtitleLines(item, snap) {
  if (!item || snap.showTranslation === false) return [];
  const mode = snap.subtitleContentMode || "translation";
  if (mode === "none") return [];
  const lt = lineTimeOf(item);
  const trans = String(item.translation || "").trim() || findTranslation(snap.tlyrics, lt);
  const roman = String(item.romanization || "").trim() || findTranslation(snap.rlyrics, lt);
  if (mode === "romanization") return roman ? [roman] : [];
  if (mode === "both") {
    const out = [];
    if (roman) out.push(roman);
    if (trans) out.push(trans);
    return out;
  }
  return trans ? [trans] : [];
}

export function detectDaylightMode(doc) {
  if (!doc) return false;
  try {
    if (doc.querySelector('button[title="切换到暗色"]')) return true;
    if (doc.querySelector('button[title="切换到日光"]')) return false;
    const win = doc.defaultView;
    const raw = win?.getComputedStyle?.(doc.documentElement)?.getPropertyValue("--text-primary")?.trim();
    if (raw) {
      const m = raw.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum < 128;
      }
    }
  } catch {}
  return false;
}

function loadBgImage(url) {
  const state = { img: null, ready: false };
  if (typeof Image === "undefined") return state;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    state.img = img;
    state.ready = true;
  };
  img.src = url;
  return state;
}

// Pre-rendered offscreen glow & 4-point star sprites for fast, silky Lumiere bloom.
function createGlowSprite(doc, innerRgba, midRgba, size = 96) {
  const c = doc.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const half = size * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.35, midRgba);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function createStarSprite(doc, coreRgba, rayRgba, size = 96) {
  const c = doc.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const half = size * 0.5;
  g.translate(half, half);

  // Soft center bloom
  const cg = g.createRadialGradient(0, 0, 0, 0, 0, half * 0.45);
  cg.addColorStop(0, coreRgba);
  cg.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = cg;
  g.beginPath();
  g.arc(0, 0, half * 0.45, 0, Math.PI * 2);
  g.fill();

  // Razor-thin 4-point star spikes (Lumiere signature)
  for (let i = 0; i < 2; i++) {
    g.save();
    g.rotate((i * Math.PI) / 2);
    const rg = g.createLinearGradient(-half, 0, half, 0);
    rg.addColorStop(0, "rgba(255,255,255,0)");
    rg.addColorStop(0.42, rayRgba);
    rg.addColorStop(0.5, coreRgba);
    rg.addColorStop(0.58, rayRgba);
    rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg;
    g.beginPath();
    g.moveTo(-half, 0);
    g.quadraticCurveTo(0, -half * 0.045, half, 0);
    g.quadraticCurveTo(0, half * 0.045, -half, 0);
    g.closePath();
    g.fill();
    g.restore();
  }
  return c;
}

function createPetal(layerIdx, w, h, randomPos = true, edgeBias = false) {
  const spec = PETAL_LAYERS[layerIdx];
  let x;
  let y;
  if (randomPos) {
    x = Math.random() * w;
    y = Math.random() * h;
  } else if (Math.random() < 0.62) {
    x = randRange(w * 0.16, w * 1.15);
    y = -randRange(18, 75);
  } else {
    x = w + randRange(12, 65);
    y = randRange(-20, h * 0.72);
  }
  if (edgeBias && randomPos && x > w * 0.28 && x < w * 0.72) {
    x = Math.random() < 0.5 ? randRange(0, w * 0.24) : randRange(w * 0.76, w);
  }
  return {
    layerIdx,
    x,
    y,
    vx: randRange(spec.speedX[0], spec.speedX[1]),
    vy: randRange(spec.speedY[0], spec.speedY[1]),
    size: randRange(spec.sizeMin, spec.sizeMax),
    alpha: randRange(spec.alphaMin, spec.alphaMax),
    paletteIdx: Math.floor(Math.random() * 3),
    rotZ: randRange(0, Math.PI * 2),
    rotZSpeed: randRange(-1.4, 1.4),
    flipPhase: randRange(0, Math.PI * 2),
    flipSpeed: randRange(1.2, 2.8),
    swayPhase: randRange(0, Math.PI * 2),
    swayFreq: randRange(0.9, 1.9),
    swayAmp: randRange(14, 34),
    life: 0,
    maxLife: 0,
  };
}

function createBokehMote(w, h) {
  const depth = Math.random();
  return {
    x: Math.random() * w,
    y: Math.random() * h,
    depth,
    radius: lerp(2.5, 11, depth * depth),
    vx: randRange(-16, -5) * (0.5 + depth),
    vy: randRange(-6, 9) * (0.5 + depth),
    phase: randRange(0, Math.PI * 2),
    twinkleFreq: randRange(0.9, 2.2),
  };
}

function drawPeachPetal(ctx, p, dayMix, alphaMul, beamLight) {
  const finalAlpha = clamp(p.alpha * alphaMul * (1 + beamLight * 0.35), 0, 1);
  if (finalAlpha < 0.015) return;

  const dayPal = DAY_PETAL_PALETTE[p.paletteIdx];
  const nightPal = NIGHT_PETAL_PALETTE[p.paletteIdx];
  const flipCos = Math.cos(p.flipPhase);
  const scaleY = 0.24 + Math.abs(flipCos) * 0.76;
  const front = flipCos >= 0;

  let colA = front ? dayPal.fill : dayPal.back;
  let colB = front ? nightPal.fill : nightPal.back;
  // Brighten petal slightly when passing through a Tyndall light beam.
  if (beamLight > 0.05) {
    const lift = beamLight * 0.32;
    colA = [lerp(colA[0], 255, lift), lerp(colA[1], 248, lift), lerp(colA[2], 245, lift)];
    colB = [lerp(colB[0], 255, lift), lerp(colB[1], 246, lift), lerp(colB[2], 255, lift)];
  }
  const fillStyle = mixRgb(colB, colA, dayMix, finalAlpha);

  const s = p.size;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rotZ);
  ctx.scale(1, scaleY);

  ctx.beginPath();
  ctx.moveTo(0, s * 0.56);
  ctx.bezierCurveTo(-s * 0.62, s * 0.28, -s * 0.58, -s * 0.44, -s * 0.12, -s * 0.56);
  ctx.quadraticCurveTo(0, -s * 0.41, s * 0.12, -s * 0.56);
  ctx.bezierCurveTo(s * 0.58, -s * 0.44, s * 0.62, s * 0.28, 0, s * 0.56);
  ctx.closePath();

  ctx.fillStyle = fillStyle;
  ctx.fill();

  if (s >= 9.5 && finalAlpha > 0.22 && p.layerIdx < 2) {
    ctx.strokeStyle = dayMix > 0.5 ? dayPal.vein : nightPal.vein;
    ctx.lineWidth = Math.max(0.6, s * 0.052);
    ctx.beginPath();
    ctx.moveTo(0, s * 0.42);
    ctx.quadraticCurveTo(s * 0.03, 0, 0, -s * 0.34);
    ctx.stroke();
  }

  ctx.restore();
}

export function createPeachBlossomVisualizer(getSnapshot) {
  let doc = null;
  let win = null;
  let canvas = null;
  let ctx = null;
  let rafId = 0;
  let running = false;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let lastTs = 0;
  let elapsedClock = 0;

  const dayBg = loadBgImage(DAY_BG_URL);
  const nightBg = loadBgImage(NIGHT_BG_URL);

  let sprites = null;
  let petals = [];
  let burstPetals = [];
  let bokehMotes = [];
  let daylightMix = 0;
  let targetDaylight = 0;
  let daylightProbeTimer = 0;
  let windGust = 0;
  let lineFlash = 0;

  let prevLineIdx = -1;
  let prevTrackId = "";
  let lineTransitionAge = 99;
  let smoothActiveIdx = -1;

  function buildSprites(targetDoc) {
    sprites = {
      nightHalo: createGlowSprite(targetDoc, "rgba(255, 224, 238, 0.92)", "rgba(196, 220, 255, 0.34)", 96),
      dayHalo: createGlowSprite(targetDoc, "rgba(255, 228, 224, 0.85)", "rgba(255, 206, 214, 0.26)", 96),
      nightStar: createStarSprite(targetDoc, "rgba(255, 250, 252, 0.98)", "rgba(218, 234, 255, 0.65)", 96),
      dayStar: createStarSprite(targetDoc, "rgba(255, 248, 232, 0.95)", "rgba(244, 186, 198, 0.58)", 96),
      bokehNight: createGlowSprite(targetDoc, "rgba(240, 246, 255, 0.85)", "rgba(255, 206, 224, 0.28)", 64),
      bokehDay: createGlowSprite(targetDoc, "rgba(255, 252, 244, 0.90)", "rgba(255, 226, 212, 0.30)", 64),
    };
  }

  function initParticles() {
    petals = [];
    for (let li = 0; li < PETAL_LAYERS.length; li++) {
      const count = PETAL_LAYERS[li].count;
      for (let i = 0; i < count; i++) {
        petals.push(createPetal(li, width, height, true, li === 2));
      }
    }
    bokehMotes = Array.from({ length: 28 }, () => createBokehMote(width, height));
  }

  function spawnLyricBurst(cx, cy, count = 6) {
    for (let i = 0; i < count; i++) {
      const p = createPetal(1, width, height, false, false);
      p.x = cx + randRange(-140, 140);
      p.y = cy + randRange(-24, 24);
      p.vx = randRange(-95, -34);
      p.vy = randRange(-26, 22);
      p.size = randRange(7.5, 14);
      p.alpha = randRange(0.62, 0.92);
      p.life = 0;
      p.maxLife = randRange(2.4, 4.0);
      burstPetals.push(p);
    }
    if (burstPetals.length > 32) {
      burstPetals.splice(0, burstPetals.length - 32);
    }
  }

  function resize() {
    if (!win || !canvas) return;
    const w = Math.max(320, win.innerWidth || 1280);
    const h = Math.max(240, win.innerHeight || 720);
    const nextDpr = Math.min(2, win.devicePixelRatio || 1);
    const targetW = Math.round(w * nextDpr);
    const targetH = Math.round(h * nextDpr);
    if (
      w === width &&
      h === height &&
      nextDpr === dpr &&
      canvas.width === targetW &&
      canvas.height === targetH
    ) {
      if (!petals.length) initParticles();
      return;
    }
    width = w;
    height = h;
    dpr = nextDpr;
    canvas.width = targetW;
    canvas.height = targetH;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    if (!petals.length) initParticles();
  }

  function computeCamera(t, energy) {
    const power = clamp(energy?.power ?? 0, 0, 1);
    const zoom = 1.012 + Math.sin(t * 0.24) * 0.014 + power * 0.012;
    const dx = Math.sin(t * 0.19 + 0.6) * 14 + Math.cos(t * 0.11) * 7;
    const dy = Math.cos(t * 0.16 + 0.3) * 8;
    const rot = Math.sin(t * 0.13) * 0.0065;
    return { zoom, dx, dy, rot };
  }

  // Build 4 animated volumetric Tyndall light beams:
  // Night: silver-blue moonlight streaming from the upper-left full moon.
  // Daylight: warm golden morning sunlight streaming from upper-right through the peach branches.
  function computeBeams(t, dayMix, energy) {
    const bass = clamp(energy?.bass ?? 0, 0, 1);
    const boost = 1 + bass * 0.35 + lineFlash * 0.55;
    const originX = lerp(width * 0.18, width * 0.86, dayMix);
    const originY = lerp(height * 0.20, -height * 0.06, dayMix);
    const baseAngle = lerp(0.56, 2.38, dayMix); // radians: down-right at night, down-left in day
    const len = Math.hypot(width, height) * 1.18;

    const specs = [
      { angleOff: -0.26, spread: 0.11, speed: 0.28, phase: 0.2, gain: 0.95 },
      { angleOff: -0.05, spread: 0.15, speed: 0.22, phase: 1.7, gain: 1.15 },
      { angleOff: 0.15, spread: 0.12, speed: 0.31, phase: 3.1, gain: 0.88 },
      { angleOff: 0.34, spread: 0.09, speed: 0.19, phase: 4.6, gain: 0.72 },
    ];

    return specs.map((s) => {
      const sway = Math.sin(t * s.speed + s.phase) * 0.065;
      const angle = baseAngle + s.angleOff + sway;
      const pulse = 0.72 + 0.28 * Math.sin(t * (s.speed * 1.6) + s.phase);
      return {
        ox: originX,
        oy: originY,
        angle,
        dx: Math.cos(angle),
        dy: Math.sin(angle),
        spread: s.spread,
        len,
        intensity: s.gain * pulse * boost,
      };
    });
  }

  function sampleBeamLight(x, y, beams) {
    let sum = 0;
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const vx = x - b.ox;
      const vy = y - b.oy;
      const along = vx * b.dx + vy * b.dy;
      if (along <= 0 || along > b.len) continue;
      const perp = Math.abs(-vx * b.dy + vy * b.dx);
      const halfW = 36 + along * Math.tan(b.spread);
      if (perp >= halfW) continue;
      const radial = 1 - perp / halfW;
      const axial = 1 - along / b.len;
      sum += radial * radial * axial * b.intensity;
    }
    return clamp(sum, 0, 1.25);
  }

  function drawCoverImage(img, alpha, swayX, swayY) {
    if (!img || alpha <= 0.005) return;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = Math.max(width / iw, height / ih) * 1.045;
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (width - dw) * 0.5 + swayX;
    const dy = (height - dh) * 0.5 + swayY;
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  function drawBackground(dayMix, cam) {
    const grad = ctx.createLinearGradient(0, 0, width * 0.28, height);
    grad.addColorStop(0, mixRgb([10, 20, 32], [231, 242, 241], dayMix));
    grad.addColorStop(0.52, mixRgb([17, 31, 47], [244, 243, 240], dayMix));
    grad.addColorStop(1, mixRgb([23, 41, 60], [247, 237, 236], dayMix));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const swayX = -cam.dx * 0.45;
    const swayY = -cam.dy * 0.45;
    if (nightBg.ready && dayMix < 0.995) {
      drawCoverImage(nightBg.img, 1 - dayMix, swayX, swayY);
    }
    if (dayBg.ready && dayMix > 0.005) {
      drawCoverImage(dayBg.img, dayMix, swayX, swayY);
    }

    // Gentle lower-edge scrim in daylight mode so Folia's bottom controls remain crisp.
    if (dayMix > 0.05) {
      const bottomGrad = ctx.createLinearGradient(0, height * 0.84, 0, height);
      bottomGrad.addColorStop(0, "rgba(255,255,255,0)");
      bottomGrad.addColorStop(1, `rgba(28, 38, 44, ${(0.11 * dayMix).toFixed(3)})`);
      ctx.fillStyle = bottomGrad;
      ctx.fillRect(0, height * 0.84, width, height * 0.16);
    }
  }

  function drawLightBeams(beams, dayMix) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const baseAlpha = lerp(0.115, 0.165, dayMix);

    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const ex = b.ox + b.dx * b.len;
      const ey = b.oy + b.dy * b.len;
      const nx = -b.dy;
      const ny = b.dx;
      const nearW = 24;
      const farW = b.len * Math.tan(b.spread);

      const g = ctx.createLinearGradient(b.ox, b.oy, ex, ey);
      const a0 = clamp(baseAlpha * b.intensity, 0, 0.34);
      g.addColorStop(0, mixRgb([205, 228, 255], [255, 242, 214], dayMix, a0 * 1.15));
      g.addColorStop(0.45, mixRgb([180, 212, 248], [255, 232, 218], dayMix, a0 * 0.55));
      g.addColorStop(1, "rgba(255,255,255,0)");

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(b.ox + nx * nearW, b.oy + ny * nearW);
      ctx.lineTo(ex + nx * farW, ey + ny * farW);
      ctx.lineTo(ex - nx * farW, ey - ny * farW);
      ctx.lineTo(b.ox - nx * nearW, b.oy - ny * nearW);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function updateAndDrawBokeh(dt, t, beams, dayMix) {
    if (!sprites) return;
    const sprite = dayMix > 0.5 ? sprites.bokehDay : sprites.bokehNight;
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    for (let i = 0; i < bokehMotes.length; i++) {
      const m = bokehMotes[i];
      m.x += (m.vx + Math.sin(t * 0.4 + m.phase) * 6) * dt;
      m.y += (m.vy + Math.cos(t * 0.35 + m.phase) * 5) * dt;
      if (m.x < -30) m.x = width + 30;
      if (m.x > width + 30) m.x = -30;
      if (m.y < -30) m.y = height + 30;
      if (m.y > height + 30) m.y = -30;

      const beam = sampleBeamLight(m.x, m.y, beams);
      const twinkle = 0.55 + 0.45 * Math.sin(t * m.twinkleFreq + m.phase);
      const alpha = (0.12 + beam * 0.52) * twinkle * lerp(0.85, 0.72, dayMix);
      if (alpha < 0.02) continue;

      const r = m.radius * (1 + beam * 0.35);
      ctx.globalAlpha = clamp(alpha, 0, 0.85);
      ctx.drawImage(sprite, m.x - r, m.y - r, r * 2, r * 2);
    }

    ctx.restore();
  }

  function updateAndDrawPetals(dt, t, energy, beams, dayMix, layerRange) {
    const [minLayer, maxLayer] = layerRange;
    const bass = clamp(energy?.bass ?? 0, 0, 1);
    const power = clamp(energy?.power ?? 0, 0, 1);
    const targetGust = bass > 0.42 ? (bass - 0.42) * 1.55 : 0;
    windGust = lerp(windGust, targetGust, clamp(dt * 2.5, 0, 1));
    const breeze = 1 + windGust * 0.9 + power * 0.24 + Math.sin(t * 0.45) * 0.14;

    const safeTop = height * 0.30;
    const safeBottom = height * 0.70;
    const safeLeft = width * 0.16;
    const safeRight = width * 0.84;

    for (let i = 0; i < petals.length; i++) {
      const p = petals[i];
      if (p.layerIdx < minLayer || p.layerIdx > maxLayer) continue;

      const sway = Math.sin(t * p.swayFreq + p.swayPhase) * p.swayAmp;
      p.x += (p.vx * breeze + sway * 0.45) * dt;
      p.y += (p.vy * (0.85 + breeze * 0.25) + Math.cos(t * p.swayFreq * 0.8 + p.swayPhase) * 8) * dt;
      p.rotZ += p.rotZSpeed * (0.8 + windGust * 0.9) * dt;
      p.flipPhase += p.flipSpeed * (0.85 + windGust * 0.7) * dt;

      if (p.x < -70 || p.y > height + 70) {
        petals[i] = createPetal(p.layerIdx, width, height, false, p.layerIdx === 2);
        continue;
      }

      let safeMul = 1;
      if (p.x > safeLeft && p.x < safeRight && p.y > safeTop && p.y < safeBottom) {
        const dx = Math.min(p.x - safeLeft, safeRight - p.x) / (width * 0.12);
        const dy = Math.min(p.y - safeTop, safeBottom - p.y) / (height * 0.10);
        const inside = clamp(Math.min(dx, dy), 0, 1);
        safeMul = lerp(1, p.layerIdx === 2 ? 0.22 : 0.44, inside);
      }

      const beam = sampleBeamLight(p.x, p.y, beams);
      drawPeachPetal(ctx, p, dayMix, safeMul, beam);
    }

    if (minLayer <= 1 && maxLayer >= 1 && burstPetals.length) {
      for (let i = burstPetals.length - 1; i >= 0; i--) {
        const p = burstPetals[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          burstPetals.splice(i, 1);
          continue;
        }
        const prog = p.life / p.maxLife;
        p.x += (p.vx * breeze + Math.sin(t * 2.1 + p.swayPhase) * 18) * dt;
        p.y += (p.vy + prog * 30) * dt;
        p.rotZ += p.rotZSpeed * 1.45 * dt;
        p.flipPhase += p.flipSpeed * 1.35 * dt;
        const fade = smoothstep(prog / 0.16) * (1 - smoothstep((prog - 0.55) / 0.45));
        const beam = sampleBeamLight(p.x, p.y, beams);
        drawPeachPetal(ctx, p, dayMix, fade, beam);
      }
    }
  }

  function drawLumiereLine({
    text,
    lineIdx,
    orientation,
    centerX,
    centerY,
    fontSize,
    scale,
    alpha,
    rotation,
    isActive,
    isPast,
    elapsed,
    duration,
    words,
    lineStart,
    beams,
    dayMix,
  }) {
    if (!text || alpha < 0.015) return;
    const isVert = orientation === "vertical";
    const subLines = isVert ? [text.trim()] : wrapLyricLine(text, width < 720 ? 11 : 15);
    if (!subLines.length) return;

    const allChars = subLines.map((l) => splitGraphemes(l));
    const totalChars = allChars.reduce((acc, arr) => acc + arr.length, 0);
    const charTimings = isActive ? buildCharTimings(words, lineStart) : null;
    const letterSpacing = fontSize * (isVert ? 0.16 : 0.12);
    const lineHeight = fontSize * 1.46;

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(rotation);
    ctx.scale(scale, scale);
    ctx.font = `500 ${fontSize}px ${SERIF_FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let spotX = 0;
    let spotY = 0;
    let spotWeight = 0;
    let globalIdx = 0;
    let nonWsIdx = 0;

    const haloSprite = sprites ? (dayMix > 0.5 ? sprites.dayHalo : sprites.nightHalo) : null;
    const starSprite = sprites ? (dayMix > 0.5 ? sprites.dayStar : sprites.nightStar) : null;
    const blockStartY = -((subLines.length - 1) * lineHeight) * 0.5;

    for (let li = 0; li < allChars.length; li++) {
      const chars = allChars[li];
      const widths = chars.map((ch) => Math.max(fontSize * 0.35, ctx.measureText(ch).width));
      const totalSpan = isVert
        ? chars.length * (fontSize + letterSpacing) - letterSpacing
        : widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * letterSpacing;
      let cursor = -totalSpan * 0.5;
      const rowY = blockStartY + li * lineHeight;

      for (let ci = 0; ci < chars.length; ci++) {
        const ch = chars[ci];
        const cw = widths[ci];
        const baseGx = isVert ? 0 : cursor + cw * 0.5;
        const baseGy = isVert ? cursor + fontSize * 0.5 : rowY;
        cursor += (isVert ? fontSize : cw) + letterSpacing;

        const isWs = !ch.trim();
        const wordTiming = charTimings
          ? charTimings[Math.min(charTimings.length - 1, nonWsIdx)]
          : null;
        if (!isWs) nonWsIdx++;

        const prog = isActive
          ? computeLumiereCharProgress(elapsed, duration, globalIdx, totalChars, wordTiming)
          : { lit: isPast ? 0.85 : 0.1, pulse: 0, gather: 1 };
        const charSeed = lineIdx * 37 + globalIdx * 13;
        globalIdx++;

        // Curved Lumiere fly-in offset as the line gathers into focus.
        const flyAmt = isActive ? 1 - prog.gather : 0;
        const flyAngle = (seededNoise(charSeed) - 0.5) * 1.4 + (isVert ? 0.5 : -0.4);
        const flyDist = flyAmt * fontSize * 0.95;
        const gx = baseGx + Math.cos(flyAngle) * flyDist * 0.55;
        const gy = baseGy + Math.sin(flyAngle) * flyDist + flyAmt * 18 - prog.pulse * 3.2;
        const charRot = flyAmt * (seededNoise(charSeed + 5) - 0.5) * 0.32;
        const cScale = isActive ? lerp(0.84, 1.0, prog.gather) + prog.pulse * 0.075 : 1;

        // World-approx coordinates to sample real Tyndall beam illumination!
        const worldX = centerX + gx * scale;
        const worldY = centerY + gy * scale;
        const beamLight = sampleBeamLight(worldX, worldY, beams);

        if (isActive && prog.pulse > 0.05) {
          spotX += gx * prog.pulse;
          spotY += gy * prog.pulse;
          spotWeight += prog.pulse;
        }

        const charAlpha =
          alpha *
          (isActive
            ? lerp(0.30, 1.0, prog.lit) * (0.35 + 0.65 * prog.gather) * (0.9 + beamLight * 0.16)
            : 1);

        // 1. Additive / screen per-character luminous halo (Lumiere bloom feel, no muddy shadowBlur).
        if (haloSprite && isActive && (prog.lit > 0.08 || beamLight > 0.25)) {
          const haloAlpha = clamp(
            charAlpha * (0.16 * prog.lit + 0.28 * prog.pulse + 0.18 * beamLight * prog.lit),
            0,
            0.75,
          );
          if (haloAlpha > 0.015) {
            const hr = fontSize * (1.25 + prog.pulse * 0.45 + beamLight * 0.25);
            ctx.save();
            ctx.globalCompositeOperation = dayMix > 0.5 ? "screen" : "lighter";
            ctx.globalAlpha = haloAlpha * lerp(1.0, 0.72, dayMix);
            ctx.drawImage(haloSprite, gx - hr, gy - hr, hr * 2, hr * 2);
            ctx.restore();
          }
        }

        // 2. Character glyph fill: strong lit/unlit contrast + subtle beam highlight.
        const unlitNight = [166, 190, 214];
        const litNight = [255, 250, 252];
        const unlitDay = [78, 96, 104];
        const litDay = [26, 35, 42];
        const litBoost = clamp(prog.lit + beamLight * 0.22 * prog.lit, 0, 1);
        const colNight = [
          lerp(unlitNight[0], litNight[0], litBoost),
          lerp(unlitNight[1], litNight[1], litBoost),
          lerp(unlitNight[2], litNight[2], litBoost),
        ];
        const colDay = [
          lerp(unlitDay[0], litDay[0], litBoost),
          lerp(unlitDay[1], litDay[1], litBoost),
          lerp(unlitDay[2], litDay[2], litBoost),
        ];

        ctx.save();
        ctx.translate(gx, gy);
        if (charRot) ctx.rotate(charRot);
        if (cScale !== 1) ctx.scale(cScale, cScale);
        // Subtle crisp readability rim in night mode only.
        if (dayMix < 0.6 && isActive) {
          ctx.fillStyle = `rgba(10, 20, 34, ${(0.34 * charAlpha * (1 - dayMix)).toFixed(3)})`;
          ctx.fillText(ch, 0, 1.5);
        }
        ctx.fillStyle = mixRgb(colNight, colDay, dayMix, clamp(charAlpha, 0, 1));
        ctx.fillText(ch, 0, 0);
        ctx.restore();

        // 3. Delicate 4-point Lumiere star sparkle on key character attack peaks.
        if (starSprite && isActive && prog.pulse > 0.14 && ch.trim() && (globalIdx % 2 === 1 || prog.pulse > 0.55)) {
          const sxOff = (seededNoise(charSeed + 2) - 0.5) * fontSize * 0.55;
          const syOff = -fontSize * (0.28 + seededNoise(charSeed + 7) * 0.22);
          const starSize = fontSize * (0.58 + prog.pulse * 0.52);
          const starRot = seededNoise(charSeed + 11) * 0.7 + (1 - prog.pulse) * 0.4;
          ctx.save();
          ctx.translate(gx + sxOff, gy + syOff);
          ctx.rotate(starRot);
          ctx.globalCompositeOperation = dayMix > 0.5 ? "screen" : "lighter";
          ctx.globalAlpha = clamp(prog.pulse * alpha * lerp(0.92, 0.76, dayMix), 0, 0.95);
          ctx.drawImage(starSprite, -starSize * 0.5, -starSize * 0.5, starSize, starSize);
          ctx.restore();
        }
      }
    }

    // 4. Broad gliding vocal spotlight pool behind active singing head.
    if (haloSprite && isActive && spotWeight > 0.05) {
      const sx = spotX / spotWeight;
      const sy = spotY / spotWeight;
      const sr = fontSize * 3.1;
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = clamp(0.18 * alpha * lerp(1.0, 0.72, dayMix), 0, 0.25);
      ctx.drawImage(haloSprite, sx - sr, sy - sr, sr * 2, sr * 2);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawLyrics(snap, dt, t, beams, dayMix) {
    const lyrics = Array.isArray(snap.lyrics) ? snap.lyrics : [];
    const activeIdx = Number.isInteger(snap.currentLineIndex) && snap.currentLineIndex < lyrics.length
      ? snap.currentLineIndex
      : findActiveLineIndex(lyrics, snap.currentTime);

    if (snap.trackId !== prevTrackId) {
      prevTrackId = snap.trackId;
      prevLineIdx = activeIdx;
      smoothActiveIdx = activeIdx;
      lineTransitionAge = 99;
      lineFlash = 0;
    } else if (activeIdx !== prevLineIdx) {
      if (prevLineIdx >= 0 && lineTextOf(lyrics[prevLineIdx])) {
        const oldOff = (seededNoise(prevLineIdx + 1) - 0.5) * width * 0.10;
        spawnLyricBurst(width * 0.5 + oldOff, height * 0.47, 6);
        lineFlash = 0.9;
      }
      prevLineIdx = activeIdx;
      lineTransitionAge = 0;
    }

    lineTransitionAge += dt;
    lineFlash = Math.max(0, lineFlash - dt * 1.8);

    if (activeIdx >= 0) {
      if (smoothActiveIdx < 0 || Math.abs(activeIdx - smoothActiveIdx) > 3) {
        smoothActiveIdx = activeIdx;
      } else {
        smoothActiveIdx = lerp(smoothActiveIdx, activeIdx, clamp(dt * 4.8, 0, 1));
      }
    }

    // Larger, commanding Lumiere-scale typography.
    const baseFont = clamp(Math.min(width * 0.05, height * 0.084), 32, 64);
    const centerX = width * 0.5;
    const centerY = height * 0.47;

    if (!lyrics.length || activeIdx < 0) {
      const title = snap.title || "YoYO Music";
      const artist = snap.artist || "";
      drawLumiereLine({
        text: title,
        lineIdx: 0,
        orientation: "horizontal",
        centerX,
        centerY: centerY - (artist ? baseFont * 0.32 : 0),
        fontSize: baseFont * 0.94,
        scale: 1 + Math.sin(t * 0.5) * 0.015,
        alpha: 0.94,
        rotation: 0,
        isActive: true,
        isPast: false,
        elapsed: 99,
        duration: 2,
        words: null,
        lineStart: NaN,
        beams,
        dayMix,
      });
      if (artist) {
        ctx.save();
        ctx.font = `400 ${Math.round(baseFont * 0.36)}px ${SERIF_FONT_STACK}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = mixRgb([204, 220, 236], [78, 94, 102], dayMix, 0.76);
        ctx.fillText(artist, centerX, centerY + baseFont * 0.85);
        ctx.restore();
      }
      return;
    }

    // 5-line spatial depth window (farPrevious, previous, current, next, farNext).
    const startIdx = Math.max(0, activeIdx - 2);
    const endIdx = Math.min(lyrics.length - 1, activeIdx + 2);
    const curLine = lyrics[activeIdx];
    const nextLine = lyrics[activeIdx + 1];
    const curStart = lineTimeOf(curLine);
    const curEnd = lineEndOf(curLine, nextLine);
    const lineDur =
      Number.isFinite(curEnd) && Number.isFinite(curStart) ? Math.max(0.6, curEnd - curStart) : 4.2;
    const elapsed = Number.isFinite(curStart) ? Math.max(0, snap.currentTime - curStart) : 0;

    const curText = lineTextOf(curLine);
    const activeOrient = curText ? pickLineOrientation(activeIdx, curText, width, height) : "horizontal";

    for (let idx = startIdx; idx <= endIdx; idx++) {
      const item = lyrics[idx];
      const itemText = lineTextOf(item);
      if (!itemText) continue;
      const rel = idx - smoothActiveIdx;
      const dist = Math.abs(rel);
      const isActive = idx === activeIdx;
      const isPast = idx < activeIdx;

      const orient = isActive ? activeOrient : pickLineOrientation(idx, itemText, width, height);
      const lineJitter = (seededNoise(idx + 3.7) - 0.5) * width * 0.14;
      const driftX = Math.sin(t * 0.46 + idx * 1.7) * 10;
      const driftY = Math.cos(t * 0.37 + idx * 1.3) * 6;

      let x;
      let y;
      if (activeOrient === "vertical") {
        // Poetic vertical stage: active line sits gracefully off-center, neighbors float horizontally aside.
        x = centerX - rel * clamp(width * 0.22, 140, 260) + driftX;
        y = centerY + (seededNoise(idx + 5.1) - 0.5) * height * 0.08 + driftY;
      } else {
        const yGap = baseFont * 2.55;
        x = centerX + lineJitter * (isActive ? 0.35 : 1.0) + driftX;
        y = centerY + rel * yGap + driftY;
      }

      // Dramatic Lumiere scale & opacity hierarchy across 5 depth slots.
      const scale =
        dist <= 1
          ? lerp(1.0, 0.64, smoothstep(dist))
          : lerp(0.64, 0.44, smoothstep(clamp(dist - 1, 0, 1)));
      const breathe = 1 + Math.sin(t * 0.52 + idx) * 0.015;

      let alpha;
      if (isActive) {
        alpha = 0.08 + 0.92 * smoothstep(clamp(lineTransitionAge / 0.38, 0, 1));
      } else if (dist <= 1.2) {
        alpha = lerp(0.88, isPast ? 0.28 : 0.35, smoothstep(clamp(dist, 0, 1)));
      } else {
        alpha = lerp(isPast ? 0.28 : 0.35, 0.10, smoothstep(clamp(dist - 1, 0, 1)));
      }

      const rot = isActive ? 0 : (seededNoise(idx + 9.1) - 0.5) * 0.028;

      drawLumiereLine({
        text: itemText,
        lineIdx: idx,
        orientation: orient,
        centerX: x,
        centerY: y,
        fontSize: baseFont * (orient === "vertical" ? 0.88 : 1.0),
        scale: scale * breathe,
        alpha,
        rotation: rot,
        isActive,
        isPast,
        elapsed,
        duration: lineDur,
        words: isActive && snap.isWordByWord ? item.words : null,
        lineStart: curStart,
        beams,
        dayMix,
      });

      if (isActive) {
        const subLines = resolveSubtitleLines(item, snap);
        if (subLines.length) {
          const transAlpha = alpha * smoothstep(elapsed / 0.45) * 0.74;
          const subFont = Math.round(baseFont * 0.34);
          ctx.save();
          ctx.font = `400 ${subFont}px ${SERIF_FONT_STACK}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = mixRgb([214, 228, 242], [72, 88, 96], dayMix, transAlpha);
          const baseTy = activeOrient === "vertical" ? height * 0.80 : y + baseFont * 1.18;
          for (let si = 0; si < subLines.length; si++) {
            ctx.fillText(subLines[si], activeOrient === "vertical" ? centerX : x, baseTy + si * subFont * 1.45);
          }
          ctx.restore();
        }
      }
    }
  }

  function frame(ts) {
    if (!running) return;
    rafId = win.requestAnimationFrame(frame);

    const dt = lastTs ? clamp((ts - lastTs) / 1000, 0.001, 0.05) : 0.016;
    lastTs = ts;
    elapsedClock += dt;

    const snap = getSnapshot ? getSnapshot() : {};

    if (typeof snap.isDaylight === "boolean") {
      targetDaylight = snap.isDaylight ? 1 : 0;
    } else {
      daylightProbeTimer += dt;
      if (daylightProbeTimer >= 0.2) {
        daylightProbeTimer = 0;
        targetDaylight = detectDaylightMode(doc) ? 1 : 0;
      }
    }
    daylightMix = lerp(daylightMix, targetDaylight, clamp(dt * 3.0, 0, 1));
    const animDt = snap.paused ? dt * 0.25 : dt;
    const cam = computeCamera(elapsedClock, snap.energy);
    const beams = computeBeams(elapsedClock, daylightMix, snap.energy);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Watercolor day/night painting with gentle parallax
    drawBackground(daylightMix, cam);

    // 2. Volumetric Tyndall light beams + floating bokeh motes
    drawLightBeams(beams, daylightMix);
    updateAndDrawBokeh(animDt, elapsedClock, beams, daylightMix);

    // 3. Far + mid beam-lit peach petals behind lyrics
    updateAndDrawPetals(animDt, elapsedClock, snap.energy, beams, daylightMix, [0, 1]);

    // 4. Lumiere-style cinematic camera stage for 5-line depth lyrics
    ctx.save();
    ctx.translate(width * 0.5 + cam.dx, height * 0.5 + cam.dy);
    ctx.rotate(cam.rot);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-width * 0.5, -height * 0.5);
    drawLyrics(snap, dt, elapsedClock, beams, daylightMix);
    ctx.restore();

    // 5. Occasional foreground petals drifting softly along edges
    updateAndDrawPetals(animDt, elapsedClock, snap.energy, beams, daylightMix, [2, 2]);

    ctx.restore();
  }

  function start(targetDoc) {
    if (!targetDoc || !targetDoc.body) return;
    if (running && doc === targetDoc && canvas && targetDoc.body.contains(canvas)) return;
    stop();

    doc = targetDoc;
    win = targetDoc.defaultView || window;
    canvas = doc.getElementById(CANVAS_ID);
    if (!canvas) {
      canvas = doc.createElement("canvas");
      canvas.id = CANVAS_ID;
      canvas.style.cssText =
        "position:fixed;inset:0;width:100%;height:100%;z-index:25;pointer-events:none;display:block;";
      doc.body.appendChild(canvas);
    }
    ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!sprites) buildSprites(doc);
    targetDaylight = detectDaylightMode(doc) ? 1 : 0;
    daylightMix = targetDaylight;
    daylightProbeTimer = 0;
    width = 0;
    height = 0;
    dpr = 1;
    lastTs = 0;
    prevLineIdx = -1;
    prevTrackId = "";
    smoothActiveIdx = -1;
    lineFlash = 0;
    burstPetals = [];
    petals = [];
    bokehMotes = [];

    resize();
    win.addEventListener("resize", resize);
    running = true;
    rafId = win.requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (rafId && win) {
      win.cancelAnimationFrame(rafId);
    }
    rafId = 0;
    if (win) {
      win.removeEventListener("resize", resize);
    }
    if (canvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
    ctx = null;
    doc = null;
    win = null;
  }

  return { start, stop };
}
