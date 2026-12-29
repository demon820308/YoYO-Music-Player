// Peach Blossom Visualizer — Authentic Lumiere Edition (落英缤纷 · 绘光实测精修版)
// Built directly from observed Folia Lumiere (绘光) architecture:
// 1. Deep darkField (0.75) pierced by a sweeping diagonal Rainbow Spectral Beam + 5-octave FBM volumetric smoke
//    blended 30% with album cover color & peach-blossom rose/gold.
// 2. 3.5x–4x giant hollow wireframe ghost typography (`线稿` + `背景歌词`) slowly scaling behind the spectral beam.
// 3. Per-character active flash: additive bloom + sharp 4-point lens star flare (`四角星芒`) + subtle independent
//    Y-axis & rotational micro-tremor as each syllable is sung.
// 4. Individual-character particle-dissolve exit (`崩解强度 1.00`) with gossamer vertical/diagonal motion-streak
//    filaments (`轨迹过渡`) dissolving into drifting smoke, golden motes, 3D backlit peach petals & foreground bokeh.
// 5. Camera viewfinder L-frame (`画框`) + left/right micro-reticles + quiet unlit neighbor preview (`unlitOpacity: 0.22`).

const CANVAS_ID = "yoyo-peach-blossom-canvas";
const SERIF_FONT_STACK =
  '"Source Han Serif SC", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';
const INLINE_WORD_TIME_RE = /<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g;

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

function easeInCubic(t) {
  const c = clamp(t, 0, 1);
  return c * c * c;
}

function lerpRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function rgbStr(rgb, alpha = 1) {
  const r = Math.round(clamp(rgb[0], 0, 255));
  const g = Math.round(clamp(rgb[1], 0, 255));
  const b = Math.round(clamp(rgb[2], 0, 255));
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(3)})`;
}

function randRange(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

function seededNoise(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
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
  const clean = String(text || "").replace(INLINE_WORD_TIME_RE, "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const graphemes = splitGraphemes(clean);
  const rows = [];
  let cur = "";
  let units = 0;
  for (const ch of graphemes) {
    const u = /[\u3000-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(ch) ? 1 : 0.56;
    if (cur && units + u > maxVisualUnits) {
      rows.push(cur.trim());
      cur = ch;
      units = u;
    } else {
      cur += ch;
      units += u;
    }
  }
  if (cur.trim()) rows.push(cur.trim());
  return rows;
}

export function pickLineOrientation(lineIdx, text, width, height) {
  const clean = String(text || "").trim();
  if (!clean || width < 640 || height < 440) return "horizontal";
  const cjk = (clean.match(/[\u3400-\u9fff]/g) || []).length;
  // CJK lyrics switch gracefully into multi-column vertical luminous typography like Lumiere preview
  if (cjk >= 3 && clean.length <= 14 && !/[A-Za-z]{4,}/.test(clean) && lineIdx % 2 === 1) {
    return "vertical";
  }
  return "horizontal";
}

export function computeLumiereCharProgress(elapsed, duration, charIndex, totalChars, wordTiming = null) {
  const count = Math.max(1, totalChars);
  if (wordTiming && Number.isFinite(wordTiming.startOffset)) {
    const dur = clamp(Number(wordTiming.duration) || 0.28, 0.14, 0.9);
    return clamp((elapsed - wordTiming.startOffset) / dur, 0, 1);
  }
  const safeDur = Math.max(0.8, Number(duration) || 3.6);
  const span = safeDur * 0.82;
  const charStart = (charIndex / count) * span;
  const charDur = clamp((span / count) * 1.45, 0.18, 0.55);
  return clamp((elapsed - charStart) / charDur, 0, 1);
}

function lineStartOf(item) {
  const v = item?.startTime ?? item?.t ?? item?.time;
  return Number.isFinite(v) ? v : NaN;
}

function lineTextOf(item) {
  return String(item?.fullText ?? item?.text ?? "").replace(INLINE_WORD_TIME_RE, "").trim();
}

export function findActiveLineIndex(lyrics, currentTime) {
  if (!Array.isArray(lyrics) || !lyrics.length) return -1;
  const t = Number(currentTime || 0) + 0.08;
  let lo = 0;
  let hi = lyrics.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const st = lineStartOf(lyrics[mid]);
    if (Number.isFinite(st) && st <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function detectDaylightMode(doc, snapshot = null) {
  if (typeof snapshot?.isDaylight === "boolean") return snapshot.isDaylight;
  try {
    const root = doc?.documentElement;
    const theme = root?.dataset?.theme || root?.getAttribute("data-theme") || "";
    if (/light|day/i.test(theme)) return true;
    if (/dark|night/i.test(theme)) return false;
  } catch {}
  return false;
}

function createLumierePaletteSampler() {
  let loadedUrl = "";
  let targetPrimary = [238, 152, 180];
  let targetLight = [255, 224, 190];
  let curPrimary = [...targetPrimary];
  let curLight = [...targetLight];

  function sample(url) {
    if (!url || url === loadedUrl) return;
    loadedUrl = url;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 16;
        c.height = 16;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return;
        g.drawImage(img, 0, 0, 16, 16);
        const data = g.getImageData(0, 0, 16, 16).data;
        let bestSat = -1;
        let bestRgb = null;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const r = data[i];
          const gr = data[i + 1];
          const b = data[i + 2];
          const mx = Math.max(r, gr, b);
          const mn = Math.min(r, gr, b);
          const lum = (r * 0.299 + gr * 0.587 + b * 0.114) / 255;
          const sat = mx > 0 ? (mx - mn) / mx : 0;
          const score = sat * (1 - Math.abs(lum - 0.52) * 1.2);
          if (score > bestSat) {
            bestSat = score;
            bestRgb = [r, gr, b];
          }
        }
        // Lumiere themeColorMix: 0.30
        if (bestRgb && bestSat > 0.1) {
          targetPrimary = lerpRgb([238, 152, 180], bestRgb, 0.32);
        }
        targetLight = lerpRgb([255, 226, 194], targetPrimary, 0.25);
      } catch {}
    };
    img.src = url;
  }

  function step(dt) {
    const k = 1 - Math.exp(-dt * 1.8);
    curPrimary = lerpRgb(curPrimary, targetPrimary, k);
    curLight = lerpRgb(curLight, targetLight, k);
    return { primary: curPrimary, light: curLight };
  }

  return { sample, step };
}

// WebGL Lumiere optical shader: deep darkField (0.75) + diagonal Rainbow Spectral Beam +
// 5-octave volumetric FBM smoke + 8-tap additive text/graphics bloom.
function createLumiereWebGLCompositor(canvas) {
  const gl =
    canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "high-performance" }) ||
    canvas.getContext("experimental-webgl");
  if (!gl) return null;

  const vsSource = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const fsSource = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uOverlay;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uEnergy;
    uniform float uVocal;
    uniform float uDaylight;
    uniform vec2 uFocusUv;
    uniform vec3 uPrimary;
    uniform vec3 uLight;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float amp = 0.5;
      mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
      for (int i = 0; i < 5; i++) {
        v += amp * noise(p);
        p = rot * p * 2.02 + vec2(1.7, 9.2);
        amp *= 0.5;
      }
      return v;
    }

    // Smooth optical rainbow spectrum (cyan -> emerald -> gold -> peach/rose -> magenta)
    vec3 spectrum(float x) {
      vec3 c1 = vec3(0.28, 0.84, 0.92);
      vec3 c2 = vec3(0.42, 0.90, 0.68);
      vec3 c3 = vec3(1.00, 0.84, 0.52);
      vec3 c4 = vec3(0.98, 0.54, 0.68);
      vec3 c5 = vec3(0.76, 0.44, 0.92);
      float t = clamp(x, 0.0, 1.0) * 4.0;
      if (t < 1.0) return mix(c1, c2, t);
      if (t < 2.0) return mix(c2, c3, t - 1.0);
      if (t < 3.0) return mix(c3, c4, t - 2.0);
      return mix(c4, c5, t - 3.0);
    }

    void main() {
      vec2 uv = vUv;
      vec2 px = 1.0 / max(uResolution, vec2(1.0));
      float aspect = uResolution.x / max(1.0, uResolution.y);
      vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

      float t = uTime * 0.16;
      float fog1 = fbm(p * 1.4 + vec2(t, -t * 0.5));
      float fog2 = fbm(p * 2.4 - vec2(t * 0.75, t * 0.4) + fog1 * 0.95);
      float smoke = clamp(fog1 * 0.5 + fog2 * 0.6, 0.0, 1.0);

      // Diagonal sweeping Rainbow Spectral Beam across the stage (Lumiere signature!)
      float beamAngle = -0.46 + sin(t * 0.35) * 0.08;
      vec2 dir = vec2(cos(beamAngle), sin(beamAngle));
      vec2 perp = vec2(-dir.y, dir.x);
      float across = dot(p - vec2(0.0, -0.04), perp);
      float along = dot(p, dir);

      float beamCore = exp(-across * across * (11.0 - fog1 * 3.5));
      float subStreaks = 0.62 + 0.38 * sin(across * 28.0 + fog2 * 4.5 + t * 2.0);
      float spectralT = clamp(across * 2.2 + 0.52 + (fog1 - 0.5) * 0.25, 0.0, 1.0);
      vec3 beamColor = mix(spectrum(spectralT), uPrimary, 0.30);
      float beamPower = beamCore * subStreaks * (0.65 + smoke * 0.75) * (0.78 + uVocal * 0.52 + uEnergy * 0.42);

      // Subtle warm focus pool around current lyric zone
      vec2 fDelta = vec2((uv.x - uFocusUv.x) * aspect, uv.y - uFocusUv.y);
      float focusGlow = exp(-dot(fDelta, fDelta) * 2.4);

      vec3 bg;
      if (uDaylight < 0.5) {
        // Deep velvet darkField (0.75) for maximum contrast with glowing lyrics & spectral beam
        vec3 darkField = vec3(0.022, 0.020, 0.032);
        bg = darkField + mix(uPrimary, uLight, fog2) * smoke * 0.14;
        bg += beamColor * beamPower * 0.46;
        bg += uLight * focusGlow * (0.09 + uVocal * 0.08);
      } else {
        vec3 paper = vec3(0.968, 0.948, 0.938);
        bg = mix(paper, mix(uPrimary, beamColor, 0.45), beamPower * 0.24 + smoke * 0.08);
      }

      // Composite 2D overlay with rich 8-tap additive optical bloom (textBloom + bloom)
      vec4 ov = texture2D(uOverlay, uv);
      vec3 bloom = vec3(0.0);
      float r1 = 4.5;
      float r2 = 11.0;
      bloom += texture2D(uOverlay, clamp(uv + vec2(r1, 0.0) * px, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv - vec2(r1, 0.0) * px, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv + vec2(0.0, r1) * px, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv - vec2(0.0, r1) * px, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv + vec2(r2, r2) * px * 0.7, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv - vec2(r2, r2) * px * 0.7, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv + vec2(r2, -r2) * px * 0.7, 0.001, 0.999)).rgb;
      bloom += texture2D(uOverlay, clamp(uv - vec2(r2, -r2) * px * 0.7, 0.001, 0.999)).rgb;
      bloom *= 0.125;

      vec3 col = bg * (1.0 - ov.a) + ov.rgb;
      if (uDaylight < 0.5) {
        col += bloom * (0.72 + uVocal * 0.45) * mix(vec3(1.0), beamColor, 0.28);
      } else {
        col += bloom * 0.09;
      }

      // Vignette + delicate organic grain + soft filmic tone curve
      float vig = smoothstep(0.44, 1.14, length(uv - 0.5) * 1.4);
      if (uDaylight < 0.5) {
        col *= 1.0 - vig * 0.54;
      } else {
        col = mix(col, col * vec3(0.95, 0.91, 0.90), vig * 0.24);
      }
      col += vec3((hash(uv * uResolution * 0.5 + fract(uTime * 15.7)) - 0.5) * 0.024);
      col = col / (vec3(1.0) + col * 0.14);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  }

  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const loc = {
    aPos: gl.getAttribLocation(prog, "aPos"),
    uOverlay: gl.getUniformLocation(prog, "uOverlay"),
    uResolution: gl.getUniformLocation(prog, "uResolution"),
    uTime: gl.getUniformLocation(prog, "uTime"),
    uEnergy: gl.getUniformLocation(prog, "uEnergy"),
    uVocal: gl.getUniformLocation(prog, "uVocal"),
    uDaylight: gl.getUniformLocation(prog, "uDaylight"),
    uFocusUv: gl.getUniformLocation(prog, "uFocusUv"),
    uPrimary: gl.getUniformLocation(prog, "uPrimary"),
    uLight: gl.getUniformLocation(prog, "uLight"),
  };

  return {
    render(overlayCanvas, w, h, params) {
      gl.viewport(0, 0, w, h);
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc.aPos);
      gl.vertexAttribPointer(loc.aPos, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlayCanvas);
      gl.uniform1i(loc.uOverlay, 0);
      gl.uniform2f(loc.uResolution, w, h);
      gl.uniform1f(loc.uTime, params.time);
      gl.uniform1f(loc.uEnergy, params.energy);
      gl.uniform1f(loc.uVocal, params.vocal);
      gl.uniform1f(loc.uDaylight, params.daylight ? 1 : 0);
      gl.uniform2f(loc.uFocusUv, params.focusUv[0], params.focusUv[1]);
      gl.uniform3f(loc.uPrimary, params.primary[0] / 255, params.primary[1] / 255, params.primary[2] / 255);
      gl.uniform3f(loc.uLight, params.light[0] / 255, params.light[1] / 255, params.light[2] / 255);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    destroy() {
      try {
        gl.deleteTexture(tex);
        gl.deleteBuffer(buf);
        gl.deleteProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      } catch {}
    },
  };
}

// Sharp 4-point optical lens star flare on actively sung characters (Lumiere 四角星芒)
function drawStarFlare(ctx, x, y, radius, color, alpha) {
  if (alpha <= 0.02 || radius <= 2) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = clamp(alpha, 0, 1);

  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 0.55);
  core.addColorStop(0, "rgba(255,255,255,0.95)");
  core.addColorStop(0.4, rgbStr(color, 0.45));
  core.addColorStop(1, rgbStr(color, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.55, 0, Math.PI * 2);
  ctx.fill();

  // Horizontal & vertical razor spikes
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.beginPath();
  ctx.moveTo(-radius, 0);
  ctx.quadraticCurveTo(0, -1.6, radius, 0);
  ctx.quadraticCurveTo(0, 1.6, -radius, 0);
  ctx.moveTo(0, -radius * 0.85);
  ctx.quadraticCurveTo(-1.6, 0, 0, radius * 0.85);
  ctx.quadraticCurveTo(1.6, 0, 0, -radius * 0.85);
  ctx.fill();
  ctx.restore();
}

function drawPetalShape(ctx, size) {
  ctx.beginPath();
  ctx.moveTo(0, size * 0.65);
  ctx.bezierCurveTo(-size * 0.62, size * 0.28, -size * 0.56, -size * 0.48, -size * 0.14, -size * 0.64);
  ctx.quadraticCurveTo(0, -size * 0.46, size * 0.14, -size * 0.64);
  ctx.bezierCurveTo(size * 0.56, -size * 0.48, size * 0.62, size * 0.28, 0, size * 0.65);
  ctx.closePath();
}

function findMatchingSubtitle(list, currentTime) {
  if (!Array.isArray(list) || !list.length) return "";
  const idx = findActiveLineIndex(list, currentTime);
  return idx >= 0 ? lineTextOf(list[idx]) : "";
}

function getPhrasePose(lineIdx, text, width, height) {
  const s1 = seededNoise(lineIdx * 17 + 5);
  const s2 = seededNoise(lineIdx * 29 + 13);
  const orientation = pickLineOrientation(lineIdx, text, width, height);
  const zones = [
    { x: 0.36, y: 0.40 },
    { x: 0.62, y: 0.48 },
    { x: 0.44, y: 0.52 },
    { x: 0.56, y: 0.38 },
    { x: 0.48, y: 0.46 },
  ];
  const z = zones[Math.abs(lineIdx) % zones.length];
  return {
    orientation,
    anchorX: clamp(z.x + (s1 - 0.5) * 0.08, 0.26, 0.74),
    anchorY: clamp(z.y + (s2 - 0.5) * 0.06, 0.30, 0.60),
  };
}

export function createPeachBlossomVisualizer(getSnapshot) {
  let hostDoc = null;
  let displayCanvas = null;
  let overlayCanvas = null;
  let overlayCtx = null;
  let fallbackCtx = null;
  let glComp = null;
  let rafId = 0;
  let running = false;
  let lastFrameMs = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let clockSec = 0;
  let resizeHandler = null;

  const paletteSampler = createLumierePaletteSampler();
  let smoothEnergy = 0;
  let smoothVocal = 0;
  let smoothTreble = 0;
  const focusUv = [0.5, 0.45];

  let motes = [];
  let petals = [];
  let bokeh = [];

  function initParticles(w, h) {
    motes = Array.from({ length: 72 }, (_, i) => ({
      x: seededNoise(i * 11 + 1) * w,
      y: seededNoise(i * 19 + 3) * h,
      r: randRange(0.8, 2.4),
      vx: randRange(-16, -3),
      vy: randRange(-7, 6),
      phase: randRange(0, Math.PI * 2),
      alpha: randRange(0.18, 0.62),
    }));

    petals = Array.from({ length: 14 }, (_, i) => ({
      x: seededNoise(i * 23 + 7) * w,
      y: seededNoise(i * 31 + 13) * h,
      size: randRange(8.5, 14.5),
      vx: randRange(-42, -18),
      vy: randRange(14, 30),
      rot: randRange(0, Math.PI * 2),
      vRot: randRange(-0.9, 0.9),
      tumble: randRange(0, Math.PI * 2),
      vTumble: randRange(0.85, 1.8),
      alpha: randRange(0.3, 0.6),
    }));

    bokeh = Array.from({ length: 4 }, (_, i) => ({
      x: ((i + 0.35) / 4) * w,
      y: (i % 2 === 0 ? 0.16 : 0.8) * h + randRange(-36, 36),
      r: randRange(66, 118),
      vx: randRange(-20, -9),
      vy: randRange(4, 11),
      alpha: randRange(0.08, 0.15),
    }));
  }

  function syncSize() {
    if (!hostDoc || !displayCanvas) return;
    const win = hostDoc.defaultView || window;
    const w = Math.max(320, win.innerWidth || 1280);
    const h = Math.max(240, win.innerHeight || 720);
    const nextDpr = Math.min(2, win.devicePixelRatio || 1);
    if (w === width && h === height && nextDpr === dpr) return;
    width = w;
    height = h;
    dpr = nextDpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    displayCanvas.width = pw;
    displayCanvas.height = ph;
    displayCanvas.style.width = `${w}px`;
    displayCanvas.style.height = `${h}px`;
    if (overlayCanvas) {
      overlayCanvas.width = pw;
      overlayCanvas.height = ph;
    }
    initParticles(w, h);
  }

  function stepAndDrawParticles(ctx, w, h, dt, palette, daylight) {
    const speedBoost = 1 + smoothEnergy * 0.65;

    ctx.save();
    for (const m of motes) {
      m.x += m.vx * dt * speedBoost;
      m.y += (m.vy + Math.sin(clockSec * 1.1 + m.phase) * 5) * dt;
      if (m.x < -10) m.x = w + 10;
      if (m.y < -10) m.y = h + 10;
      if (m.y > h + 10) m.y = -10;

      const twinkle = 0.55 + 0.45 * Math.sin(clockSec * 2.5 + m.phase) + smoothTreble * 0.45;
      const a = clamp(m.alpha * twinkle, 0, 0.9);
      const col = daylight ? palette.primary : palette.light;
      const grad = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 3.2);
      grad.addColorStop(0, rgbStr(col, a));
      grad.addColorStop(1, rgbStr(col, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    for (const p of petals) {
      p.x += (p.vx - smoothEnergy * 20) * dt;
      p.y += (p.vy + Math.sin(clockSec * 1.2 + p.tumble) * 8) * dt;
      p.rot += p.vRot * dt;
      p.tumble += p.vTumble * dt;
      if (p.x < -30) {
        p.x = w + randRange(10, 60);
        p.y = randRange(-20, h * 0.78);
      }
      if (p.y > h + 30) {
        p.y = -20;
        p.x = randRange(w * 0.15, w + 40);
      }
      const flip = Math.cos(p.tumble);
      const petalCol = daylight ? [232, 138, 162] : lerpRgb(palette.primary, palette.light, 0.48);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.max(0.22, Math.abs(flip)));
      drawPetalShape(ctx, p.size);
      ctx.fillStyle = rgbStr(petalCol, p.alpha);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    for (const b of bokeh) {
      b.x += b.vx * dt * speedBoost;
      b.y += b.vy * dt;
      if (b.x < -b.r * 1.5) {
        b.x = w + b.r * 1.4;
        b.y = randRange(h * 0.08, h * 0.88);
      }
      if (b.y > h + b.r * 1.5) b.y = -b.r * 1.2;

      const bCol = daylight ? palette.primary : lerpRgb(palette.primary, palette.light, 0.45);
      const grad = ctx.createRadialGradient(b.x, b.y, b.r * 0.12, b.x, b.y, b.r);
      grad.addColorStop(0, rgbStr(bCol, b.alpha * 0.72));
      grad.addColorStop(0.55, rgbStr(bCol, b.alpha * 0.34));
      grad.addColorStop(1, rgbStr(bCol, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Draw Lumiere 3.5x giant hollow wireframe ghost word drifting behind the spectral beam (`线稿`)
  function drawGiantWireframeGhost(ctx, text, idx, elapsed, dur, w, h, palette, daylight) {
    if (!text) return;
    const parts = text.split(/[，,。！？!?\s]+/).filter(Boolean);
    const keyWord = parts[idx % parts.length] || text.slice(0, 4);
    const shortWord = keyWord.length > 8 ? keyWord.slice(0, 8) : keyWord;
    const life = clamp(elapsed / Math.max(1.5, dur), 0, 1.4);
    const alpha = Math.sin(clamp(life, 0, 1) * Math.PI) * (daylight ? 0.11 : 0.14);
    if (alpha <= 0.008) return;

    const fontSize = Math.round(clamp(Math.min(w, h) * 0.28, 96, 220));
    const scale = 0.94 + life * 0.14;
    const gx = w * (idx % 2 === 0 ? 0.56 : 0.44) - life * 26;
    const gy = h * 0.45 + Math.sin(clockSec * 0.4 + idx) * 14;

    ctx.save();
    ctx.translate(gx, gy);
    ctx.scale(scale, scale);
    ctx.font = `600 ${fontSize}px ${SERIF_FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = rgbStr(daylight ? palette.primary : [255, 248, 244], alpha);
    ctx.lineWidth = 1.15;
    ctx.strokeText(shortWord, 0, 0);
    ctx.restore();
  }

  // Draw a single phrase with Lumiere star-flare ignition, micro-tremor, and gossamer-filament dissolve
  function drawLumierePhrase(ctx, idx, line, nextLine, nowTime, isHero, w, h, palette, daylight) {
    const text = lineTextOf(line);
    if (!text) return null;

    const lineStart = lineStartOf(line) || 0;
    const nextStart = nextLine && Number.isFinite(lineStartOf(nextLine)) ? lineStartOf(nextLine) : lineStart + 4.2;
    const dur = Math.max(1.0, nextStart - lineStart);
    const elapsed = nowTime - lineStart;
    const exitAge = elapsed - dur;
    if (elapsed < -0.55 || exitAge > 2.2) return null;

    const pose = getPhrasePose(idx, text, w, h);
    const enterT = easeOutCubic(clamp((elapsed + 0.5) / 0.72, 0, 1));
    const exitT = exitAge > 0 ? easeInCubic(clamp(exitAge / 2.2, 0, 1)) : 0;
    const lifeAlpha = enterT * (1 - exitT);
    if (lifeAlpha <= 0.01) return pose;

    const inkLit = daylight ? [174, 54, 86] : [255, 252, 248];
    const inkUnlit = daylight ? [98, 76, 84] : [228, 222, 226];
    const fontSize = Math.round(clamp(Math.min(w * 0.048, h * 0.072) * (isHero ? 1.0 : 0.76), 26, 62));
    const wordTimings = Array.isArray(line?.words) ? line.words : null;

    const baseX = pose.anchorX * w - exitT * 38;
    const baseY = pose.anchorY * h + Math.sin(clockSec * 0.8 + idx) * 6;

    ctx.save();
    ctx.translate(baseX, baseY);
    ctx.font = `500 ${fontSize}px ${SERIF_FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (pose.orientation === "vertical") {
      const chars = splitGraphemes(text);
      const stepY = fontSize * 1.15;
      const startY = -((chars.length - 1) * 0.5) * stepY;

      for (let i = 0; i < chars.length; i += 1) {
        const wt = wordTimings && wordTimings[i]
          ? {
              startOffset: (wordTimings[i].startTime ?? lineStart) - lineStart,
              duration: (wordTimings[i].endTime ?? 0) - (wordTimings[i].startTime ?? 0),
            }
          : null;
        const p = computeLumiereCharProgress(elapsed, dur, i, chars.length, wt);
        const lit = smoothstep(p);
        const n = seededNoise(idx * 37 + i * 19);

        // Acoustic micro-tremor while active + vertical gossamer dissolve on exit (`崩解强度 1.00`)
        const tremorX = isHero && lit > 0.1 && lit < 0.98 ? Math.sin(clockSec * 14 + i * 2.1) * 2.2 : 0;
        const tremorY = isHero && lit > 0.1 ? Math.sin(clockSec * 6.5 + i * 1.3) * 3.5 : 0;
        const dissolveX = exitT * (n - 0.5) * 145;
        const dissolveY = -exitT * (55 + n * 160);

        const x = (1 - enterT) * (n - 0.5) * 45 + tremorX + dissolveX;
        const y = startY + i * stepY + (1 - enterT) * 26 + tremorY + dissolveY - lit * 5;
        const rot = (n - 0.5) * 0.06 * lit + exitT * (n - 0.5) * 0.55;

        drawLumiereGlyph(ctx, chars[i], x, y, rot, fontSize, p, lit, exitT, lifeAlpha, isHero, {
          inkUnlit,
          inkLit,
          light: palette.light,
          daylight,
        });
      }
    } else {
      const maxUnits = w > 1100 ? 16 : 12;
      const rows = wrapLyricLine(text, maxUnits);
      const rowGap = fontSize * 1.38;
      const startY = -((rows.length - 1) * 0.5) * rowGap;
      const allGraphemes = rows.map((r) => splitGraphemes(r));
      const totalChars = Math.max(1, allGraphemes.reduce((a, g) => a + g.length, 0));

      let cursor = 0;
      for (let r = 0; r < allGraphemes.length; r += 1) {
        const chars = allGraphemes[r];
        const widths = chars.map((ch) => ctx.measureText(ch).width + fontSize * 0.05);
        const totalW = widths.reduce((a, b) => a + b, 0);
        let cx = -totalW * 0.5;
        const ry = startY + r * rowGap;

        for (let c = 0; c < chars.length; c += 1) {
          const ch = chars[c];
          const cw = widths[c];
          const baseCharX = cx + cw * 0.5;
          cx += cw;
          const wt = wordTimings && wordTimings[cursor]
            ? {
                startOffset: (wordTimings[cursor].startTime ?? lineStart) - lineStart,
                duration: (wordTimings[cursor].endTime ?? 0) - (wordTimings[cursor].startTime ?? 0),
              }
            : null;
          const p = computeLumiereCharProgress(elapsed, dur, cursor, totalChars, wt);
          const lit = smoothstep(p);
          const n = seededNoise(idx * 43 + cursor * 17);
          cursor += 1;

          // Subtle per-letter vertical wave & micro-rotation + vertical/diagonal dissolve trails on exit
          const tremorY = isHero ? Math.sin(clockSec * 5.2 + cursor * 0.9) * (2.5 + lit * 2.5) : 0;
          const dissolveX = exitT * (n - 0.55) * 130;
          const dissolveY = exitT * (n < 0.5 ? -1 : 1) * (45 + n * 145);
          const x = baseCharX + (1 - enterT) * 28 + dissolveX;
          const y = ry + (1 - enterT) * (18 + (n - 0.5) * 20) + tremorY + dissolveY - lit * 6;
          const rot = (n - 0.5) * 0.08 * lit + exitT * (n - 0.5) * 0.6;

          drawLumiereGlyph(ctx, ch, x, y, rot, fontSize, p, lit, exitT, lifeAlpha, isHero, {
            inkUnlit,
            inkLit,
            light: palette.light,
            daylight,
          });
        }
      }
    }

    ctx.restore();
    return pose;
  }

  function drawLumiereGlyph(ctx, ch, x, y, rot, fontSize, rawP, lit, exitT, lifeAlpha, isHero, style) {
    const { inkUnlit, inkLit, light, daylight } = style;
    const baseAlpha = (isHero ? lerp(0.22, 0.99, lit) : 0.35) * lifeAlpha;
    if (baseAlpha <= 0.01) return;

    // Gossamer vertical motion-streak filament during particle-dissolve exit (`轨迹过渡`)
    if (exitT > 0.02 && !daylight) {
      const streakLen = (24 + exitT * 95) * (1 - exitT * 0.4);
      const streakGrad = ctx.createLinearGradient(x, y, x, y + streakLen);
      streakGrad.addColorStop(0, rgbStr(light, baseAlpha * 0.55));
      streakGrad.addColorStop(1, rgbStr(light, 0));
      ctx.save();
      ctx.strokeStyle = streakGrad;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + streakLen);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const scale = lerp(0.95, 1.08 + smoothVocal * 0.05, lit) * (1 - exitT * 0.15);
    ctx.scale(scale, scale);

    const col = isHero ? lerpRgb(inkUnlit, inkLit, lit) : inkUnlit;
    if (!daylight && isHero && lit > 0.15) {
      ctx.shadowColor = rgbStr(light, (0.55 + smoothVocal * 0.38) * lit * lifeAlpha);
      ctx.shadowBlur = fontSize * (0.34 + lit * 0.22);
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = rgbStr(col, baseAlpha);
    ctx.fillText(ch, 0, 0);
    ctx.restore();

    // Sharp 4-point optical lens star flare right as syllable ignites (`唱中爆闪 + 四角星芒`)
    if (!daylight && isHero && rawP > 0.05 && rawP < 0.85 && exitT < 0.05) {
      const flash = Math.sin(clamp((rawP - 0.05) / 0.8, 0, 1) * Math.PI);
      if (flash > 0.25) {
        drawStarFlare(ctx, x, y - fontSize * 0.06, fontSize * (0.55 + flash * 0.45), light, flash * 0.82 * lifeAlpha);
      }
    }
  }

  function drawViewfinderFrame(ctx, w, h, ink, daylight) {
    const margin = Math.round(Math.min(w, h) * 0.036);
    const arm = Math.round(Math.min(w, h) * 0.022);
    ctx.save();
    ctx.strokeStyle = rgbStr(ink, daylight ? 0.22 : 0.26);
    ctx.lineWidth = 1;
    // Four L-shaped camera viewfinder corners (`画框`)
    for (const [cx, cy, dx, dy] of [
      [margin, margin, 1, 1],
      [w - margin, margin, -1, 1],
      [margin, h - margin, 1, -1],
      [w - margin, h - margin, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * arm, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * arm);
      ctx.stroke();
    }
    // Left & right micro-reticles (`左右小准星`)
    for (const rx of [margin + 12, w - margin - 12]) {
      ctx.beginPath();
      ctx.moveTo(rx - 5, h * 0.5);
      ctx.lineTo(rx + 5, h * 0.5);
      ctx.moveTo(rx, h * 0.5 - 5);
      ctx.lineTo(rx, h * 0.5 + 5);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLyricsStage(ctx, w, h, snap, palette, daylight, dt) {
    const lyrics = Array.isArray(snap.lyrics) ? snap.lyrics : [];
    const nowTime = Number(snap.currentTime || 0);
    const activeIdx = Number.isInteger(snap.currentLineIndex)
      ? snap.currentLineIndex
      : findActiveLineIndex(lyrics, nowTime);

    const inkMain = daylight ? [42, 28, 34] : [255, 248, 244];

    if (!lyrics.length || activeIdx < 0) {
      focusUv[0] = lerp(focusUv[0], 0.5, 1 - Math.exp(-dt * 2));
      focusUv[1] = lerp(focusUv[1], 0.45, 1 - Math.exp(-dt * 2));
      const titleSize = Math.round(clamp(Math.min(w, h) * 0.058, 30, 62));
      ctx.save();
      ctx.font = `500 ${titleSize}px ${SERIF_FONT_STACK}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = rgbStr(inkMain, 0.92);
      ctx.fillText(snap.title || "YoYO Music", w * 0.5 + Math.sin(clockSec * 0.45) * 14, h * 0.45);
      if (snap.artist) {
        ctx.font = `400 ${Math.round(titleSize * 0.36)}px ${SERIF_FONT_STACK}`;
        ctx.fillStyle = rgbStr(palette.light, 0.74);
        ctx.fillText(snap.artist, w * 0.5 + Math.sin(clockSec * 0.45) * 10, h * 0.45 + titleSize * 0.92);
      }
      ctx.restore();
      drawViewfinderFrame(ctx, w, h, inkMain, daylight);
      return;
    }

    // 1. Giant 3.5x wireframe ghost word behind spectral beam (`线稿` + `背景歌词`)
    const curLine = lyrics[activeIdx];
    const nextLine = activeIdx + 1 < lyrics.length ? lyrics[activeIdx + 1] : null;
    const curStart = lineStartOf(curLine) || 0;
    const curDur = nextLine && Number.isFinite(lineStartOf(nextLine)) ? Math.max(1.2, lineStartOf(nextLine) - curStart) : 4.2;
    drawGiantWireframeGhost(ctx, lineTextOf(curLine), activeIdx, nowTime - curStart, curDur, w, h, palette, daylight);

    // 2. Overlapping previous (dissolving with gossamer filaments) + current (hero) phrases
    const minIdx = Math.max(0, activeIdx - 1);
    let activePose = null;
    for (let idx = minIdx; idx <= activeIdx; idx += 1) {
      const pose = drawLumierePhrase(
        ctx,
        idx,
        lyrics[idx],
        lyrics[idx + 1] || null,
        nowTime,
        idx === activeIdx,
        w,
        h,
        palette,
        daylight
      );
      if (idx === activeIdx && pose) activePose = pose;
    }

    if (activePose) {
      const k = 1 - Math.exp(-dt * 2.4);
      focusUv[0] = lerp(focusUv[0], activePose.anchorX, k);
      focusUv[1] = lerp(focusUv[1], activePose.anchorY, k);
    }

    // 3. Quiet unlit next-line preview + translation pinned softly near bottom (`unlitOpacity: 0.22`)
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const subSize = Math.round(clamp(Math.min(w, h) * 0.021, 13, 18));
    ctx.font = `400 ${subSize}px ${SERIF_FONT_STACK}`;
    if (snap.showTranslation !== false) {
      const subList = snap.subtitleContentMode === "romaji" ? snap.rlyrics : snap.tlyrics;
      const subText = findMatchingSubtitle(subList, nowTime);
      if (subText) {
        ctx.fillStyle = rgbStr(palette.light, daylight ? 0.72 : 0.72);
        ctx.fillText(subText, w * 0.5, h * 0.77);
      }
    }
    if (nextLine) {
      const nextText = lineTextOf(nextLine);
      if (nextText) {
        ctx.fillStyle = rgbStr(inkMain, 0.22);
        ctx.fillText(nextText, w * 0.5, h * 0.815);
      }
    }
    ctx.restore();

    drawViewfinderFrame(ctx, w, h, inkMain, daylight);
  }

  function renderFrame(nowMs) {
    if (!running || !hostDoc || !displayCanvas) return;
    rafId = (hostDoc.defaultView || window).requestAnimationFrame(renderFrame);

    const dt = lastFrameMs ? clamp((nowMs - lastFrameMs) / 1000, 0.001, 0.05) : 0.016;
    lastFrameMs = nowMs;
    clockSec += dt;

    syncSize();
    const snap = typeof getSnapshot === "function" ? getSnapshot() || {} : {};
    if (snap.coverUrl) paletteSampler.sample(snap.coverUrl);
    const palette = paletteSampler.step(dt);
    const daylight = detectDaylightMode(hostDoc, snap);

    const energy = snap.energy || {};
    smoothEnergy = lerp(smoothEnergy, Number(energy.power) || 0, 1 - Math.exp(-dt * 5.5));
    smoothVocal = lerp(smoothVocal, Number(energy.vocal) || 0, 1 - Math.exp(-dt * 6.0));
    smoothTreble = lerp(smoothTreble, Number(energy.treble) || 0, 1 - Math.exp(-dt * 8.0));

    if (glComp && overlayCtx && overlayCanvas) {
      overlayCtx.save();
      overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      overlayCtx.clearRect(0, 0, width, height);
      stepAndDrawParticles(overlayCtx, width, height, dt, palette, daylight);
      drawLyricsStage(overlayCtx, width, height, snap, palette, daylight, dt);
      overlayCtx.restore();

      glComp.render(overlayCanvas, displayCanvas.width, displayCanvas.height, {
        time: clockSec,
        energy: smoothEnergy,
        vocal: smoothVocal,
        daylight,
        focusUv,
        primary: palette.primary,
        light: palette.light,
      });
    } else if (fallbackCtx) {
      fallbackCtx.save();
      fallbackCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fallbackCtx.fillStyle = daylight ? "#f6f1ee" : "#08070d";
      fallbackCtx.fillRect(0, 0, width, height);
      stepAndDrawParticles(fallbackCtx, width, height, dt, palette, daylight);
      drawLyricsStage(fallbackCtx, width, height, snap, palette, daylight, dt);
      fallbackCtx.restore();
    }
  }

  function start(doc) {
    if (!doc?.body) return;
    if (running && hostDoc === doc && displayCanvas && doc.body.contains(displayCanvas)) return;
    stop();
    hostDoc = doc;

    displayCanvas = doc.createElement("canvas");
    displayCanvas.id = CANVAS_ID;
    Object.assign(displayCanvas.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      zIndex: "25",
      pointerEvents: "none",
      display: "block",
    });
    doc.body.appendChild(displayCanvas);

    glComp = createLumiereWebGLCompositor(displayCanvas);
    if (glComp) {
      overlayCanvas = doc.createElement("canvas");
      overlayCtx = overlayCanvas.getContext("2d");
    } else {
      fallbackCtx = displayCanvas.getContext("2d");
    }

    syncSize();
    const win = doc.defaultView || window;
    resizeHandler = () => syncSize();
    win.addEventListener("resize", resizeHandler);

    running = true;
    lastFrameMs = 0;
    rafId = win.requestAnimationFrame(renderFrame);
  }

  function stop() {
    running = false;
    const win = hostDoc?.defaultView || window;
    if (rafId) {
      try {
        win.cancelAnimationFrame(rafId);
      } catch {}
      rafId = 0;
    }
    if (resizeHandler && win) {
      try {
        win.removeEventListener("resize", resizeHandler);
      } catch {}
      resizeHandler = null;
    }
    if (glComp) {
      glComp.destroy();
      glComp = null;
    }
    if (displayCanvas && displayCanvas.parentNode) {
      displayCanvas.parentNode.removeChild(displayCanvas);
    }
    displayCanvas = null;
    overlayCanvas = null;
    overlayCtx = null;
    fallbackCtx = null;
    hostDoc = null;
    width = 0;
    height = 0;
  }

  return { start, stop };
}
