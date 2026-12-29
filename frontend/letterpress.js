// Letterpress Visualizer (活字印刷 · 宋版铅字与宣纸压印)
// Design archetype: Folia mod:letterpress:letterpress blended with editorial broadsheet depth.
// 1. Aged cotton paper / composing-tray WebGL shader (with smooth Canvas 2D fallback) featuring
//    anisotropic paper fibers, subtle halftone ink grain, warm plate-lamp pool, and cover tinting.
// 2. Three-layer typographic hierarchy:
//    - 4x-5x giant hollow/embossed woodblock background glyph
//    - 2x-3x asymmetric movable lead-type matrix cells (horizontal proof-sheet / vertical column mix)
//    - 1x quiet bottom dual-line subtitle safe above Folia's bottom capsule bar
// 3. Per-character tilted ink-inverted stamp block slams down on vocal cues with elastic settle,
//    cinnabar red carved seal stamps, printer crop marks & registration crosshairs.
// 4. Staggered outgoing line lift/scatter transition so the composing bed never flashes blank.

const CANVAS_ID = "yoyo-letterpress-canvas";
const SERIF_FONT_STACK =
  '"Source Han Serif SC", "Noto Serif SC", "Songti SC", "STSong", "FangSong", "SimSun", Georgia, serif';
const MONO_FONT_STACK =
  '"JetBrains Mono", "Cascadia Mono", "Consolas", "Courier New", monospace';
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

function easeOutBack(t) {
  const c = clamp(t, 0, 1);
  const s = 1.70158;
  return 1 + (s + 1) * Math.pow(c - 1, 3) + s * Math.pow(c - 1, 2);
}

function easeOutCubic(t) {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function seededNoise(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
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

export function splitGraphemes(text) {
  const s = String(text || "");
  if (!s) return [];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const seg = new Intl.Segmenter("zh", { granularity: "grapheme" });
    return Array.from(seg.segment(s), (item) => item.segment);
  }
  return Array.from(s);
}

function isCjkChar(ch) {
  return /[\u3000-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(ch);
}

export function lineStartOf(line) {
  if (!line) return 0;
  const raw = line.startTime ?? line.time ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

export function lineTextOf(line) {
  if (!line) return "";
  return String(line.fullText ?? line.text ?? "")
    .replace(INLINE_WORD_TIME_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function findActiveLineIndex(lyrics, currentTime, explicitIndex) {
  if (!Array.isArray(lyrics) || lyrics.length === 0) return -1;
  if (Number.isInteger(explicitIndex) && explicitIndex >= 0 && explicitIndex < lyrics.length) {
    return explicitIndex;
  }
  let idx = -1;
  for (let i = 0; i < lyrics.length; i++) {
    if (lineStartOf(lyrics[i]) <= currentTime + 0.04) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

export function findMatchingSubtitle(list, startTime, tolerance = 0.75) {
  if (!Array.isArray(list) || list.length === 0) return "";
  let best = "";
  let bestDist = tolerance;
  for (let i = 0; i < list.length; i++) {
    const t = lineStartOf(list[i]);
    const d = Math.abs(t - startTime);
    if (d <= bestDist) {
      bestDist = d;
      best = lineTextOf(list[i]);
    }
  }
  return best;
}

export function wrapLeadTypeRows(text, maxUnits = 11) {
  const clean = String(text || "").replace(INLINE_WORD_TIME_RE, "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chars = splitGraphemes(clean);
  const rows = [];
  let cur = [];
  let units = 0;
  for (const ch of chars) {
    const u = ch === " " ? 0.45 : isCjkChar(ch) ? 1 : 0.62;
    if (cur.length > 0 && units + u > maxUnits) {
      if (ch === " ") continue;
      rows.push(cur);
      cur = [ch];
      units = u;
    } else {
      cur.push(ch);
      units += u;
    }
  }
  if (cur.length > 0) rows.push(cur);
  return rows;
}

export function pickLetterpressLayout(lineIdx, text, width, height) {
  const clean = String(text || "").trim();
  if (!clean || width < 680 || height < 460) return "horizontal";
  const cjk = (clean.match(/[\u3400-\u9fff]/g) || []).length;
  const hasLongWord = /[A-Za-z]{5,}/.test(clean);
  // Alternate short CJK lines into classic right-to-left vertical movable-type columns.
  if (cjk >= 4 && clean.length <= 16 && !hasLongWord && lineIdx % 3 === 1) {
    return "vertical";
  }
  return "horizontal";
}

export function computeLetterpressCharState(line, charIndex, totalChars, currentTime, nextStartTime) {
  const lineStart = lineStartOf(line);
  const words = Array.isArray(line?.words) ? line.words : null;
  let charStart = 0;
  let charEnd = 0;

  if (words && words.length > 0) {
    let cursor = 0;
    let found = null;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const len = Math.max(1, splitGraphemes(w?.text || "").length);
      if (charIndex < cursor + len) {
        const wStart = Number(w?.startTime ?? lineStart);
        const wEnd = Number(w?.endTime ?? (wStart + 0.32));
        const frac0 = (charIndex - cursor) / len;
        const frac1 = (charIndex - cursor + 1) / len;
        charStart = lerp(wStart, Math.max(wStart + 0.08, wEnd), frac0);
        charEnd = lerp(wStart, Math.max(wStart + 0.16, wEnd), frac1);
        found = true;
        break;
      }
      cursor += len;
    }
    if (!found) {
      const last = words[words.length - 1];
      charStart = Number(last?.startTime ?? lineStart);
      charEnd = Math.max(charStart + 0.25, Number(last?.endTime ?? (charStart + 0.32)));
    }
  } else {
    const lineDur = clamp(
      Number.isFinite(nextStartTime) && nextStartTime > lineStart ? nextStartTime - lineStart : 3.2,
      1.1,
      6.5
    );
    const step = (lineDur * 0.78) / Math.max(1, totalChars);
    charStart = lineStart + charIndex * step;
    charEnd = charStart + Math.max(0.22, step * 1.15);
  }

  if (currentTime < charStart) {
    return { status: "pending", progress: 0, sinceStart: -1, impact: 0 };
  }
  const dur = Math.max(0.14, charEnd - charStart);
  const sinceStart = currentTime - charStart;
  const progress = clamp(sinceStart / dur, 0, 1);
  // Stamp impact envelope peaks quickly right after character onset.
  const impact = sinceStart >= 0 && sinceStart < 0.36 ? 1 - sinceStart / 0.36 : 0;
  return {
    status: currentTime <= charEnd + 0.08 ? "active" : "sung",
    progress,
    sinceStart,
    impact,
  };
}

function detectDaylightMode(snapshot) {
  if (typeof snapshot?.isDaylight === "boolean") return snapshot.isDaylight;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: light)").matches;
  }
  return false;
}

function createCoverPaletteSampler() {
  let lastUrl = "";
  let targetAccent = [184, 58, 45]; // Cinnabar vermilion default
  let curAccent = [...targetAccent];
  let sampleCanvas = null;
  let sampleCtx = null;
  let pending = false;

  function sample(coverUrl) {
    const url = String(coverUrl || "").trim();
    if (!url || url === lastUrl || pending || typeof Image === "undefined") return;
    lastUrl = url;
    pending = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      pending = false;
      try {
        if (!sampleCanvas) {
          sampleCanvas = document.createElement("canvas");
          sampleCanvas.width = 24;
          sampleCanvas.height = 24;
          sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
        }
        if (!sampleCtx) return;
        sampleCtx.clearRect(0, 0, 24, 24);
        sampleCtx.drawImage(img, 0, 0, 24, 24);
        const data = sampleCtx.getImageData(0, 0, 24, 24).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let weightSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3] / 255;
          if (a < 0.5) continue;
          const pr = data[i];
          const pg = data[i + 1];
          const pb = data[i + 2];
          const maxC = Math.max(pr, pg, pb);
          const minC = Math.min(pr, pg, pb);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          const w = 0.25 + sat * 1.4;
          r += pr * w;
          g += pg * w;
          b += pb * w;
          weightSum += w;
        }
        if (weightSum > 0) {
          // Blend 30% cover color with classic cinnabar so typography stays grounded in print.
          const avg = [r / weightSum, g / weightSum, b / weightSum];
          targetAccent = lerpRgb([184, 58, 45], avg, 0.3);
        }
      } catch {
        // Cross-origin canvas tainting falls back silently to cinnabar.
      }
    };
    img.onerror = () => {
      pending = false;
    };
    img.src = url;
  }

  function step(dt) {
    const k = 1 - Math.exp(-dt * 2.5);
    curAccent = lerpRgb(curAccent, targetAccent, k);
    return curAccent;
  }

  return { sample, step };
}

function createLetterpressWebGLCompositor(canvas) {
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
    uniform float uStampImpact;
    uniform float uDaylight;
    uniform vec2 uFocusUv;
    uniform vec3 uAccent;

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
      for (int i = 0; i < 4; i++) {
        v += amp * noise(p);
        p *= 2.03;
        amp *= 0.5;
      }
      return v;
    }

    void main() {
      vec2 uv = vUv;
      float aspect = uResolution.x / max(1.0, uResolution.y);
      vec2 p = vec2(uv.x * aspect, uv.y);

      // Aged cotton paper / composing tray fibers (anisotropic FBM + fine linen tooth)
      float fiberX = fbm(vec2(p.x * 16.0, p.y * 120.0));
      float fiberY = fbm(vec2(p.x * 95.0, p.y * 14.0));
      float macro = fbm(p * 3.8 + vec2(0.0, uTime * 0.012));
      float tooth = hash(floor(gl_FragCoord.xy * 0.75)) - 0.5;

      vec3 dayBase = vec3(0.935, 0.902, 0.835);
      vec3 nightBase = vec3(0.106, 0.098, 0.088);
      vec3 base = mix(nightBase, dayBase, uDaylight);

      // Subtle paper fiber & warm age staining
      float stain = (macro - 0.5) * 0.065;
      float fibers = (fiberX * 0.55 + fiberY * 0.45 - 0.5) * 0.045;
      base += (stain + fibers) * mix(0.65, 1.0, uDaylight);
      base += tooth * mix(0.022, 0.018, uDaylight);

      // Subtle halftone press grain (gentle dot grid feeling)
      vec2 dotGrid = fract(gl_FragCoord.xy / 6.0) - 0.5;
      float dotMask = smoothstep(0.45, 0.1, length(dotGrid));
      base -= dotMask * mix(0.008, 0.012, uDaylight);

      // Warm plate-lamp pool tracking the active galley focus
      vec2 d = (uv - uFocusUv) * vec2(aspect, 1.0);
      float lamp = exp(-dot(d, d) * 2.15);
      vec3 lampTint = mix(uAccent * 0.32 + vec3(0.28, 0.23, 0.16), vec3(1.0, 0.97, 0.91), uDaylight);
      base = mix(base, base + lampTint * mix(0.16, 0.09, uDaylight), lamp * (0.65 + uEnergy * 0.35));

      // Subtle cover-accent corner bleed
      float bleed = smoothstep(0.95, 0.0, length(uv - vec2(0.12, 0.18)));
      base = mix(base, uAccent, bleed * mix(0.08, 0.045, uDaylight));

      // Soft vignette
      float vig = smoothstep(0.92, 0.22, length((uv - 0.5) * vec2(1.08, 1.15)));
      base *= mix(0.68, 1.0, vig);

      // Tiny plate-impact ink misregistration on syllable stamp hit
      vec2 offset = vec2(uStampImpact * 0.0022, 0.0);
      vec4 ovMain = texture2D(uOverlay, uv);
      float ovGhostR = texture2D(uOverlay, uv + offset).a;
      vec3 finalCol = mix(base, ovMain.rgb, ovMain.a);

      // Ghostly offset edge only during heavy stamp slam
      if (uStampImpact > 0.04) {
        finalCol = mix(finalCol, uAccent, clamp(ovGhostR - ovMain.a, 0.0, 1.0) * uStampImpact * 0.26);
      }

      gl_FragColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
    }
  `;

  function compile(type, src) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const loc = {
    overlay: gl.getUniformLocation(program, "uOverlay"),
    resolution: gl.getUniformLocation(program, "uResolution"),
    time: gl.getUniformLocation(program, "uTime"),
    energy: gl.getUniformLocation(program, "uEnergy"),
    stampImpact: gl.getUniformLocation(program, "uStampImpact"),
    daylight: gl.getUniformLocation(program, "uDaylight"),
    focusUv: gl.getUniformLocation(program, "uFocusUv"),
    accent: gl.getUniformLocation(program, "uAccent"),
  };

  function resize(w, h) {
    gl.viewport(0, 0, w, h);
  }

  function render(overlayCanvas, params) {
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlayCanvas);

    gl.uniform1i(loc.overlay, 0);
    gl.uniform2f(loc.resolution, params.width, params.height);
    gl.uniform1f(loc.time, params.time);
    gl.uniform1f(loc.energy, params.energy);
    gl.uniform1f(loc.stampImpact, params.stampImpact);
    gl.uniform1f(loc.daylight, params.daylight ? 1.0 : 0.0);
    gl.uniform2f(loc.focusUv, params.focusUv[0], params.focusUv[1]);
    gl.uniform3f(
      loc.accent,
      params.accent[0] / 255,
      params.accent[1] / 255,
      params.accent[2] / 255
    );

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function dispose() {
    gl.deleteTexture(tex);
    gl.deleteBuffer(buf);
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
  }

  return { resize, render, dispose };
}

function drawCropMark(ctx, x, y, dx, dy, len, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + dx * 4, y);
  ctx.lineTo(x + dx * len, y);
  ctx.moveTo(x, y + dy * 4);
  ctx.lineTo(x, y + dy * len);
  ctx.stroke();
}

function drawRegistrationTarget(ctx, x, y, r, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x - r * 1.6, y);
  ctx.lineTo(x + r * 1.6, y);
  ctx.moveTo(x, y - r * 1.6);
  ctx.lineTo(x, y + r * 1.6);
  ctx.stroke();
}

function drawSealStamp(ctx, x, y, size, char, color, alpha, tiltRad, scale) {
  if (!char || alpha <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tiltRad);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;

  const half = size * 0.5;
  ctx.fillStyle = color;
  ctx.fillRect(-half, -half, size, size);

  // Inner carved border (白文印边框)
  ctx.strokeStyle = "rgba(244,236,220,0.88)";
  ctx.lineWidth = Math.max(1.2, size * 0.06);
  ctx.strokeRect(-half + size * 0.1, -half + size * 0.1, size * 0.8, size * 0.8);

  // Seal glyph
  ctx.fillStyle = "rgba(246,239,226,0.96)";
  ctx.font = `700 ${Math.round(size * 0.56)}px ${SERIF_FONT_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(char, 0, size * 0.03);

  ctx.restore();
}

function pickSealChar(title, lineText) {
  const cleanLine = String(lineText || "").replace(/[^\u3400-\u9fffA-Za-z]/g, "");
  if (cleanLine) return cleanLine[0].toUpperCase();
  const cleanTitle = String(title || "").replace(/[^\u3400-\u9fffA-Za-z]/g, "");
  if (cleanTitle) return cleanTitle[0].toUpperCase();
  return "印";
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function createLetterpressVisualizer(getSnapshot) {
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

  const paletteSampler = createCoverPaletteSampler();
  let smoothEnergy = 0;
  let smoothStampImpact = 0;
  const focusUv = [0.5, 0.44];

  let lastTrackId = "";
  let lastLineIndex = -2;
  let lineEnterSec = 0;
  let outgoingLine = null; // { index, line, text, exitStartSec, layout }
  let dustMotes = [];

  function initDust(w, h) {
    dustMotes = Array.from({ length: 28 }, (_, i) => ({
      x: seededNoise(i * 13 + 5) * w,
      y: seededNoise(i * 29 + 7) * h,
      r: 0.7 + seededNoise(i * 37 + 11) * 1.4,
      vx: -6 + seededNoise(i * 41 + 3) * 12,
      vy: 3 + seededNoise(i * 53 + 17) * 9,
      phase: seededNoise(i * 61 + 2) * Math.PI * 2,
      alpha: 0.12 + seededNoise(i * 71 + 19) * 0.25,
    }));
  }

  function resize() {
    if (!displayCanvas) return;
    const win = hostDoc?.defaultView || window;
    width = Math.max(320, Math.round(win.innerWidth || 1280));
    height = Math.max(240, Math.round(win.innerHeight || 720));
    dpr = Math.min(2, Number(win.devicePixelRatio) || 1);

    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (displayCanvas.width !== pw || displayCanvas.height !== ph) {
      displayCanvas.width = pw;
      displayCanvas.height = ph;
    }
    if (overlayCanvas && (overlayCanvas.width !== pw || overlayCanvas.height !== ph)) {
      overlayCanvas.width = pw;
      overlayCanvas.height = ph;
    }
    if (glComp) {
      glComp.resize(pw, ph);
    }
    initDust(width, height);
  }

  function drawLineMatrix(ctx, opts) {
    const {
      line,
      lineIndex,
      text,
      nextStartTime,
      currentTime,
      layout,
      alpha,
      enterProgress,
      exitProgress,
      isDaylight,
      inkColor,
      paperColor,
      accentColor,
      dimColor,
      cellBorderColor,
      cellBgPending,
      cellBgSung,
    } = opts;

    if (!text || alpha <= 0.01) return { stampImpact: 0, focusX: width * 0.5, focusY: height * 0.44 };

    const safeTop = height * 0.16;
    const safeBottom = height * 0.75;
    const safeH = safeBottom - safeTop;
    const safeW = Math.min(width * 0.78, 960);

    // Slight asymmetric editorial offset per line index
    const shiftX = ((seededNoise(lineIndex * 17.3 + 2.1) - 0.5) * width * 0.05) * (layout === "vertical" ? 1.5 : 1);
    const shiftY = (seededNoise(lineIndex * 23.7 + 4.9) - 0.5) * safeH * 0.08;
    const cx = width * 0.5 + shiftX;
    const cy = safeTop + safeH * 0.5 + shiftY;

    let maxImpact = 0;

    if (layout === "vertical") {
      // Classic right-to-left movable-type columns for short CJK lines
      const chars = splitGraphemes(text);
      const maxPerCol = Math.max(4, Math.min(7, Math.ceil(chars.length / 2)));
      const cols = [];
      for (let i = 0; i < chars.length; i += maxPerCol) {
        cols.push(chars.slice(i, i + maxPerCol));
      }
      const cellSize = clamp(
        Math.min((safeH * 0.86) / Math.max(1, maxPerCol), (safeW * 0.52) / Math.max(1, cols.length)) * 0.88,
        42,
        78
      );
      const gapX = Math.max(14, cellSize * 0.28);
      const gapY = Math.max(8, cellSize * 0.14);
      const totalW = cols.length * cellSize + (cols.length - 1) * gapX;
      const startRight = cx + totalW * 0.5 - cellSize * 0.5;

      let flatIdx = 0;
      for (let c = 0; c < cols.length; c++) {
        const col = cols[c];
        const colX = startRight - c * (cellSize + gapX);
        const colH = col.length * cellSize + (col.length - 1) * gapY;
        const startY = cy - colH * 0.5 + cellSize * 0.5;

        // Vertical galley rule beside each column
        ctx.save();
        ctx.globalAlpha = alpha * 0.26;
        ctx.strokeStyle = cellBorderColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(colX + cellSize * 0.5 + gapX * 0.5, startY - cellSize * 0.65);
        ctx.lineTo(colX + cellSize * 0.5 + gapX * 0.5, startY + colH - cellSize * 0.35);
        ctx.stroke();
        ctx.restore();

        for (let r = 0; r < col.length; r++) {
          const ch = col[r];
          const charState = computeLetterpressCharState(line, flatIdx, chars.length, currentTime, nextStartTime);
          maxImpact = Math.max(maxImpact, charState.impact);
          const seed = lineIndex * 97 + flatIdx * 13.7;
          const cellY = startY + r * (cellSize + gapY);

          drawLeadTypeCell(ctx, {
            x: colX,
            y: cellY,
            w: cellSize,
            h: cellSize,
            ch,
            seed,
            charState,
            alpha,
            enterProgress,
            exitProgress,
            isDaylight,
            inkColor,
            paperColor,
            accentColor,
            dimColor,
            cellBorderColor,
            cellBgPending,
            cellBgSung,
          });
          flatIdx++;
        }
      }

      // Red carved seal stamp at lower-left of vertical block
      const sealProgress = smoothstep((enterProgress - 0.12) / 0.5);
      drawSealStamp(
        ctx,
        cx - totalW * 0.5 - cellSize * 0.68,
        cy + Math.min(safeH * 0.28, cellSize * 1.9),
        clamp(cellSize * 0.62, 28, 42),
        pickSealChar(opts.title, text),
        accentColor,
        alpha * sealProgress * 0.92,
        -0.06,
        lerp(1.45, 1.0, easeOutBack(sealProgress))
      );
    } else {
      // Horizontal proof-sheet rows with crisp metal-type grid cells
      const maxUnits = width < 760 ? 8 : 11;
      const rows = wrapLeadTypeRows(text, maxUnits);
      const longestRow = rows.reduce((m, r) => {
        const u = r.reduce((s, ch) => s + (ch === " " ? 0.45 : isCjkChar(ch) ? 1 : 0.62), 0);
        return Math.max(m, u);
      }, 1);

      const cellH = clamp(
        Math.min((safeH * 0.72) / Math.max(1, rows.length), (safeW * 0.92) / Math.max(1, longestRow)) * 0.88,
        40,
        82
      );
      const rowGap = Math.max(14, cellH * 0.26);
      const colGap = Math.max(7, cellH * 0.12);
      const totalH = rows.length * cellH + (rows.length - 1) * rowGap;
      const startY = cy - totalH * 0.5 + cellH * 0.5;
      const totalChars = rows.reduce((s, r) => s + r.length, 0);

      let flatIdx = 0;
      let sealX = cx;
      let sealY = startY;

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cellWidths = row.map((ch) => (ch === " " ? cellH * 0.42 : isCjkChar(ch) ? cellH : cellH * 0.68));
        const rowW = cellWidths.reduce((s, w) => s + w, 0) + Math.max(0, row.length - 1) * colGap;
        let xCursor = cx - rowW * 0.5;
        const rowY = startY + r * (cellH + rowGap);

        // Fine horizontal composing-stick baseline rule
        ctx.save();
        ctx.globalAlpha = alpha * 0.22;
        ctx.strokeStyle = cellBorderColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - rowW * 0.5 - 16, rowY + cellH * 0.5 + 4);
        ctx.lineTo(cx + rowW * 0.5 + 16, rowY + cellH * 0.5 + 4);
        ctx.stroke();
        ctx.restore();

        for (let i = 0; i < row.length; i++) {
          const ch = row[i];
          const cw = cellWidths[i];
          const charX = xCursor + cw * 0.5;
          const charState = computeLetterpressCharState(line, flatIdx, totalChars, currentTime, nextStartTime);
          maxImpact = Math.max(maxImpact, charState.impact);
          const seed = lineIndex * 101 + flatIdx * 17.3;

          if (ch !== " ") {
            drawLeadTypeCell(ctx, {
              x: charX,
              y: rowY,
              w: cw,
              h: cellH,
              ch,
              seed,
              charState,
              alpha,
              enterProgress,
              exitProgress,
              isDaylight,
              inkColor,
              paperColor,
              accentColor,
              dimColor,
              cellBorderColor,
              cellBgPending,
              cellBgSung,
            });
          }

          xCursor += cw + colGap;
          flatIdx++;
        }

        if (r === rows.length - 1) {
          sealX = cx + rowW * 0.5 + clamp(cellH * 0.58, 28, 46);
          sealY = rowY;
        }
      }

      const sealProgress = smoothstep((enterProgress - 0.1) / 0.45);
      if (sealX < width - 48) {
        drawSealStamp(
          ctx,
          sealX,
          sealY,
          clamp(cellH * 0.56, 26, 38),
          pickSealChar(opts.title, text),
          accentColor,
          alpha * sealProgress * 0.9,
          0.07,
          lerp(1.42, 1.0, easeOutBack(sealProgress))
        );
      }
    }

    return { stampImpact: maxImpact, focusX: cx, focusY: cy };
  }

  function drawLeadTypeCell(ctx, p) {
    const {
      x,
      y,
      w,
      h,
      ch,
      seed,
      charState,
      alpha,
      enterProgress,
      exitProgress,
      isDaylight,
      inkColor,
      paperColor,
      accentColor,
      dimColor,
      cellBorderColor,
      cellBgPending,
      cellBgSung,
    } = p;

    const jitterX = (seededNoise(seed + 1.1) - 0.5) * 3.5;
    const jitterY = (seededNoise(seed + 2.3) - 0.5) * 3.5;
    const baseTilt = (seededNoise(seed + 3.7) - 0.5) * 0.045;

    // Staggered enter settle & exit scatter
    const staggerDelay = (seededNoise(seed + 5.1) * 0.28);
    const localEnter = smoothstep((enterProgress - staggerDelay) / Math.max(0.2, 1 - staggerDelay));
    const exitDriftX = exitProgress * (seededNoise(seed + 7.3) - 0.5) * 68;
    const exitDriftY = exitProgress * (-18 - seededNoise(seed + 8.9) * 34);
    const exitTilt = exitProgress * (seededNoise(seed + 11.2) - 0.5) * 0.28;

    const isActive = charState.status === "active";
    const isSung = charState.status === "sung";

    // Active stamp block tilts slightly & slams down with crisp bounce
    const activeTilt = isActive
      ? (seededNoise(seed + 13.5) >= 0.5 ? 1 : -1) * 0.062
      : 0;
    const impactScale = isActive
      ? lerp(1.24, 1.03, easeOutBack(clamp(charState.sinceStart / 0.22, 0, 1)))
      : 1;
    const enterScale = lerp(0.86, 1.0, easeOutCubic(localEnter));
    const enterY = (1 - easeOutCubic(localEnter)) * 14;

    ctx.save();
    ctx.translate(x + jitterX + exitDriftX, y + jitterY + enterY + exitDriftY);
    ctx.rotate(baseTilt + activeTilt + exitTilt);
    ctx.scale(enterScale * impactScale, enterScale * impactScale);
    ctx.globalAlpha = alpha * clamp(localEnter, 0, 1);

    const hw = w * 0.5;
    const hh = h * 0.5;

    if (isActive) {
      // Inverted block stamp (黑底白字反白块带倾角拍打高亮)
      ctx.save();
      ctx.fillStyle = isDaylight ? "rgba(26,22,18,0.18)" : "rgba(0,0,0,0.42)";
      ctx.fillRect(-hw + 3, -hh + 4, w, h);
      ctx.restore();

      ctx.fillStyle = inkColor;
      ctx.fillRect(-hw, -hh, w, h);

      // Vermilion inner hairline tick on top/bottom edge of active slug
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-hw + 3, -hh + 3);
      ctx.lineTo(hw - 3, -hh + 3);
      ctx.moveTo(-hw + 3, hh - 3);
      ctx.lineTo(hw - 3, hh - 3);
      ctx.stroke();

      ctx.fillStyle = paperColor;
    } else if (isSung) {
      // Deeply impressed inked metal cell
      ctx.fillStyle = cellBgSung;
      ctx.fillRect(-hw, -hh, w, h);
      ctx.strokeStyle = cellBorderColor;
      ctx.lineWidth = 1.1;
      ctx.strokeRect(-hw, -hh, w, h);
      ctx.fillStyle = inkColor;
    } else {
      // Un-inked blind-debossed pending cell
      ctx.fillStyle = cellBgPending;
      ctx.fillRect(-hw, -hh, w, h);
      ctx.strokeStyle = cellBorderColor;
      ctx.lineWidth = 0.75;
      ctx.globalAlpha *= 0.42;
      ctx.strokeRect(-hw, -hh, w, h);
      ctx.globalAlpha = alpha * clamp(localEnter, 0, 1) * 0.52;
      ctx.fillStyle = dimColor;
    }

    const fontPx = Math.round(clamp(h * 0.58, 22, 50));
    ctx.font = `${isActive ? 700 : 600} ${fontPx}px ${SERIF_FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ch, 0, fontPx * 0.04);

    ctx.restore();
  }

  function renderFrame(nowMs) {
    if (!running || !displayCanvas) return;
    const dt = lastFrameMs > 0 ? clamp((nowMs - lastFrameMs) / 1000, 0.001, 0.08) : 0.016;
    lastFrameMs = nowMs;

    const snap = typeof getSnapshot === "function" ? getSnapshot() || {} : {};
    const paused = Boolean(snap.paused);
    if (!paused) {
      clockSec += dt;
    }

    paletteSampler.sample(snap.coverUrl);
    const accentRgb = paletteSampler.step(dt);
    const isDaylight = detectDaylightMode(snap);

    const energyRaw = clamp(Number(snap.energy?.power) || 0, 0, 1);
    smoothEnergy = lerp(smoothEnergy, energyRaw, 1 - Math.exp(-dt * 8));

    const lyrics = Array.isArray(snap.lyrics) ? snap.lyrics : [];
    const currentTime = Math.max(0, Number(snap.currentTime) || 0);
    const activeIdx = findActiveLineIndex(lyrics, currentTime, snap.currentLineIndex);

    // Track change resets transition history cleanly
    if (snap.trackId !== lastTrackId) {
      lastTrackId = snap.trackId;
      lastLineIndex = activeIdx;
      outgoingLine = null;
      lineEnterSec = clockSec;
    } else if (activeIdx !== lastLineIndex) {
      if (lastLineIndex >= 0 && lastLineIndex < lyrics.length) {
        const prevText = lineTextOf(lyrics[lastLineIndex]);
        if (prevText) {
          outgoingLine = {
            index: lastLineIndex,
            line: lyrics[lastLineIndex],
            text: prevText,
            exitStartSec: clockSec,
            layout: pickLetterpressLayout(lastLineIndex, prevText, width, height),
          };
        }
      }
      lastLineIndex = activeIdx;
      lineEnterSec = clockSec;
    }

    // Prepare typography palette for Day (cream paper + charcoal ink) vs Night (inked tray + ivory ink)
    const paperRgb = isDaylight ? [239, 230, 213] : [27, 25, 22];
    const inkRgb = isDaylight ? [34, 30, 26] : [236, 229, 214];
    const dimRgb = isDaylight ? [108, 98, 86] : [132, 122, 108];

    const paperColor = rgbStr(paperRgb, 1);
    const inkColor = rgbStr(inkRgb, 1);
    const accentColor = rgbStr(accentRgb, 1);
    const dimColor = rgbStr(dimRgb, 0.85);
    const ruleColor = isDaylight ? "rgba(42,36,30,0.22)" : "rgba(232,224,206,0.18)";
    const cellBorderColor = isDaylight ? "rgba(40,34,28,0.42)" : "rgba(224,214,194,0.3)";
    const cellBgPending = isDaylight ? "rgba(255,250,240,0.28)" : "rgba(255,248,236,0.04)";
    const cellBgSung = isDaylight ? "rgba(252,247,238,0.62)" : "rgba(236,229,214,0.09)";

    const ctx = glComp ? overlayCtx : fallbackCtx;
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (glComp) {
      ctx.clearRect(0, 0, width, height);
    } else {
      // Smooth Canvas 2D fallback background
      ctx.fillStyle = paperColor;
      ctx.fillRect(0, 0, width, height);
      const grad = ctx.createRadialGradient(
        width * focusUv[0],
        height * focusUv[1],
        20,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72
      );
      grad.addColorStop(0, rgbStr(accentRgb, isDaylight ? 0.05 : 0.1));
      grad.addColorStop(1, isDaylight ? "rgba(92,76,58,0.16)" : "rgba(0,0,0,0.45)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // 1. Subtle 4x-5x giant woodblock background glyph (hollow hairline stroke)
    const activeLine = activeIdx >= 0 ? lyrics[activeIdx] : null;
    const activeText = activeLine ? lineTextOf(activeLine) : "";
    const ghostChar = pickSealChar(snap.title, activeText);
    const ghostSize = Math.round(Math.min(width, height) * 0.54);
    ctx.save();
    ctx.translate(
      width * 0.5 + Math.sin(clockSec * 0.22) * 18,
      height * 0.45 + Math.cos(clockSec * 0.18) * 10
    );
    ctx.font = `700 ${ghostSize}px ${SERIF_FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = isDaylight ? "rgba(38,32,26,0.065)" : "rgba(236,229,214,0.05)";
    ctx.lineWidth = 1.6;
    ctx.strokeText(ghostChar, 0, 0);
    ctx.restore();

    // 2. Printer's galley frame, crop marks & registration crosshairs
    const marginX = Math.max(26, Math.min(72, width * 0.055));
    const marginY = Math.max(24, Math.min(54, height * 0.05));
    const frameW = width - marginX * 2;
    const frameH = height - marginY * 2;

    ctx.strokeStyle = ruleColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(marginX, marginY, frameW, frameH);

    drawCropMark(ctx, marginX, marginY, -1, -1, 18, ruleColor);
    drawCropMark(ctx, marginX + frameW, marginY, 1, -1, 18, ruleColor);
    drawCropMark(ctx, marginX, marginY + frameH, -1, 1, 18, ruleColor);
    drawCropMark(ctx, marginX + frameW, marginY + frameH, 1, 1, 18, ruleColor);

    drawRegistrationTarget(ctx, marginX + 18, height * 0.5, 5.5, ruleColor);
    drawRegistrationTarget(ctx, marginX + frameW - 18, height * 0.5, 5.5, ruleColor);

    // Top-left & top-right monospaced press metadata
    ctx.save();
    ctx.fillStyle = dimColor;
    ctx.font = `500 11px ${MONO_FONT_STACK}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const plateNo = String(Math.max(1, activeIdx + 1)).padStart(2, "0");
    const totalNo = String(Math.max(1, lyrics.length)).padStart(2, "0");
    ctx.fillText(`LETTERPRESS // PLATE ${plateNo}/${totalNo}`, marginX + 14, marginY + 11);

    ctx.textAlign = "right";
    const titleStr = String(snap.title || "YoYO Music").slice(0, 26);
    const artistStr = snap.artist ? ` — ${String(snap.artist).slice(0, 18)}` : "";
    ctx.fillText(`${titleStr}${artistStr}  [${formatClock(currentTime)}]`, marginX + frameW - 14, marginY + 11);
    ctx.restore();

    // 3. Soft cotton lint / dry pigment dust motes
    for (let i = 0; i < dustMotes.length; i++) {
      const m = dustMotes[i];
      if (!paused) {
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.x < 0) m.x += width;
        if (m.x > width) m.x -= width;
        if (m.y > height) m.y -= height;
      }
      const twinkle = 0.55 + 0.45 * Math.sin(clockSec * 1.4 + m.phase);
      ctx.fillStyle = isDaylight
        ? `rgba(74,62,48,${(m.alpha * twinkle).toFixed(3)})`
        : `rgba(232,220,198,${(m.alpha * twinkle).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Outgoing line lifting/scattering gently off the composing stick
    let frameImpact = 0;
    if (outgoingLine) {
      const exitElapsed = clockSec - outgoingLine.exitStartSec;
      const exitDur = 0.52;
      if (exitElapsed >= exitDur) {
        outgoingLine = null;
      } else {
        const exitP = smoothstep(exitElapsed / exitDur);
        drawLineMatrix(ctx, {
          line: outgoingLine.line,
          lineIndex: outgoingLine.index,
          text: outgoingLine.text,
          nextStartTime: currentTime,
          currentTime: currentTime - 99,
          layout: outgoingLine.layout,
          alpha: (1 - exitP) * 0.72,
          enterProgress: 1,
          exitProgress: exitP,
          title: snap.title,
          isDaylight,
          inkColor,
          paperColor,
          accentColor,
          dimColor,
          cellBorderColor,
          cellBgPending,
          cellBgSung,
        });
      }
    }

    // 5. Active line foreground movable-type cells
    if (activeLine && activeText) {
      const nextLine = activeIdx + 1 < lyrics.length ? lyrics[activeIdx + 1] : null;
      const nextStartTime = nextLine ? lineStartOf(nextLine) : NaN;
      const enterProgress = clamp((clockSec - lineEnterSec) / 0.42, 0, 1);
      const layout = pickLetterpressLayout(activeIdx, activeText, width, height);
      const result = drawLineMatrix(ctx, {
        line: activeLine,
        lineIndex: activeIdx,
        text: activeText,
        nextStartTime,
        currentTime,
        layout,
        alpha: 1,
        enterProgress,
        exitProgress: 0,
        title: snap.title,
        isDaylight,
        inkColor,
        paperColor,
        accentColor,
        dimColor,
        cellBorderColor,
        cellBgPending,
        cellBgSung,
      });
      frameImpact = result.stampImpact;
      focusUv[0] = lerp(focusUv[0], clamp(result.focusX / width, 0.2, 0.8), 1 - Math.exp(-dt * 4));
      focusUv[1] = lerp(focusUv[1], clamp(result.focusY / height, 0.2, 0.8), 1 - Math.exp(-dt * 4));
    } else if (lyrics.length === 0) {
      // Quiet composing-bed title proof when no lyrics are loaded
      drawLineMatrix(ctx, {
        line: { startTime: 0 },
        lineIndex: 0,
        text: String(snap.title || "活字印刷").slice(0, 12),
        nextStartTime: 4,
        currentTime: 0.2,
        layout: "horizontal",
        alpha: 0.9,
        enterProgress: 1,
        exitProgress: 0,
        title: snap.title,
        isDaylight,
        inkColor,
        paperColor,
        accentColor,
        dimColor,
        cellBorderColor,
        cellBgPending,
        cellBgSung,
      });
    }

    smoothStampImpact = lerp(smoothStampImpact, frameImpact, 1 - Math.exp(-dt * 14));

    // 6. Quiet 1x bottom fallback dual-line subtitle (above Folia capsule control bar)
    if (activeLine && activeText) {
      const subY = height * 0.845;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `500 ${clamp(Math.round(width * 0.012), 13, 16)}px ${SERIF_FONT_STACK}`;
      ctx.fillStyle = isDaylight ? "rgba(38,32,26,0.58)" : "rgba(232,224,206,0.58)";
      ctx.fillText(activeText, width * 0.5, subY);

      let secondary = "";
      if (snap.showTranslation !== false) {
        const subList = snap.subtitleContentMode === "romaji" ? snap.rlyrics : snap.tlyrics;
        secondary = findMatchingSubtitle(subList, lineStartOf(activeLine));
      }
      if (!secondary && activeIdx + 1 < lyrics.length) {
        secondary = lineTextOf(lyrics[activeIdx + 1]);
      }
      if (secondary) {
        ctx.font = `400 ${clamp(Math.round(width * 0.0105), 11, 14)}px ${SERIF_FONT_STACK}`;
        ctx.fillStyle = isDaylight ? "rgba(58,48,38,0.42)" : "rgba(212,202,184,0.38)";
        ctx.fillText(secondary, width * 0.5, subY + 22);
      }
      ctx.restore();
    }

    ctx.restore();

    if (glComp) {
      glComp.render(overlayCanvas, {
        width: displayCanvas.width,
        height: displayCanvas.height,
        time: clockSec,
        energy: smoothEnergy,
        stampImpact: smoothStampImpact,
        daylight: isDaylight,
        focusUv,
        accent: accentRgb,
      });
    }

    rafId = (hostDoc?.defaultView || window).requestAnimationFrame(renderFrame);
  }

  function start(doc) {
    stop();
    hostDoc = doc || document;
    if (!hostDoc?.body) return;

    const existing = hostDoc.getElementById(CANVAS_ID);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    displayCanvas = hostDoc.createElement("canvas");
    displayCanvas.id = CANVAS_ID;
    displayCanvas.setAttribute("aria-hidden", "true");
    Object.assign(displayCanvas.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      zIndex: "25",
      pointerEvents: "none",
    });
    hostDoc.body.appendChild(displayCanvas);

    overlayCanvas = hostDoc.createElement("canvas");
    overlayCtx = overlayCanvas.getContext("2d");

    try {
      glComp = createLetterpressWebGLCompositor(displayCanvas);
    } catch {
      glComp = null;
    }
    if (!glComp) {
      fallbackCtx = displayCanvas.getContext("2d");
    }

    running = true;
    lastFrameMs = 0;
    lastTrackId = "";
    lastLineIndex = -2;
    outgoingLine = null;
    resize();

    const win = hostDoc.defaultView || window;
    resizeHandler = () => resize();
    win.addEventListener("resize", resizeHandler);
    rafId = win.requestAnimationFrame(renderFrame);
  }

  function stop() {
    running = false;
    const win = hostDoc?.defaultView || (typeof window !== "undefined" ? window : null);
    if (rafId && win) {
      win.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (resizeHandler && win) {
      win.removeEventListener("resize", resizeHandler);
      resizeHandler = null;
    }
    if (glComp) {
      try {
        glComp.dispose();
      } catch {
        // Ignore GL teardown failures when context is already lost.
      }
      glComp = null;
    }
    if (displayCanvas && displayCanvas.parentNode) {
      displayCanvas.parentNode.removeChild(displayCanvas);
    }
    displayCanvas = null;
    overlayCanvas = null;
    overlayCtx = null;
    fallbackCtx = null;
    outgoingLine = null;
    hostDoc = null;
  }

  return { start, stop };
}
