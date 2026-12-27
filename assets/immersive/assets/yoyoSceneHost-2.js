// Minimal scene host implementing the createCinemaRuntime contract.
// Keeps the 3D scene canvas on top (transparent hole over the screen)
// and warps the existing 2D stage surface into the projected screen quad.

const DPR_BY_QUALITY = {
  low: 0.75,
  medium: 1,
  high: () => Math.min(window.devicePixelRatio || 1, 2),
};

function solveLinear8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

function fmtMatrixNum(v) {
  return Math.abs(v) < 1e-12 ? "0" : String(Number(v.toPrecision(10)));
}

// Computes CSS matrix3d mapping (0,0)->q[0], (w,0)->q[1], (w,h)->q[2], (0,h)->q[3].
export function computeQuadMatrix3d(srcW, srcH, quad) {
  if (!quad || quad.length !== 4 || srcW <= 0 || srcH <= 0) return null;
  for (const p of quad) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !(p.w > 0.01)) {
      return null;
    }
  }
  const src = [
    [0, 0],
    [srcW, 0],
    [srcW, srcH],
    [0, srcH],
  ];
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [sx, sy] = src[i];
    const dx = quad[i].x / quad[i].w;
    const dy = quad[i].y / quad[i].w;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }
  const h = solveLinear8(A, b);
  if (!h || h.some((v) => !Number.isFinite(v))) return null;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;
  // Column-major 4x4 matrix for CSS matrix3d.
  return `matrix3d(${fmtMatrixNum(h0)},${fmtMatrixNum(h3)},0,${fmtMatrixNum(h6)},${fmtMatrixNum(h1)},${fmtMatrixNum(h4)},0,${fmtMatrixNum(h7)},0,0,1,0,${fmtMatrixNum(h2)},${fmtMatrixNum(h5)},0,1)`;
}

function makeEmitter() {
  const listeners = new Set();
  return {
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    emit: () => {
      listeners.forEach((cb) => {
        try {
          cb();
        } catch (err) {
          console.warn("[SceneHost] listener failed", err);
        }
      });
    },
  };
}

function resolveDpr(quality) {
  const entry = DPR_BY_QUALITY[quality] ?? DPR_BY_QUALITY.high;
  return typeof entry === "function" ? entry() : entry;
}

function normalizeSong(song) {
  const accent = song?.accentColor || "#ffd6a8";
  return {
    coverUrl: song?.coverUrl || null,
    title: song?.title || "",
    theme: { dark: { accentColor: accent } },
  };
}

function resetSurface(el) {
  if (!el) return;
  el.style.transform = "";
  el.style.transformOrigin = "";
  el.style.visibility = "";
  el.style.willChange = "";
}

export function mountSceneHost({
  sceneDef,
  container,
  surfaceEl,
  initialOptions,
  initialSong,
  getPaused,
  getAudio,
  onViewpoints,
  onError,
}) {
  let disposed = false;
  let rafId = 0;
  let runtime = null;
  let options = initialOptions || {};
  let song = normalizeSong(initialSong);
  let lastTrackKey = `${initialSong?.trackId || ""}|${initialSong?.coverUrl || ""}`;
  let lastPaused = Boolean(getPaused());

  const anchors = [];
  const settingsEmitter = makeEmitter();
  const qualityEmitter = makeEmitter();
  const events = new Map();

  const emitEvent = (name, payload) => {
    const set = events.get(name);
    if (!set) return;
    set.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.warn(`[SceneHost] event "${name}" handler failed`, err);
      }
    });
  };

  let lastMatrix = "";
  const applySurfaceQuad = (quad) => {
    if (!surfaceEl || disposed) return;
    const matrix = computeQuadMatrix3d(
      surfaceEl.offsetWidth || window.innerWidth,
      surfaceEl.offsetHeight || window.innerHeight,
      quad
    );
    if (!matrix) {
      if (lastMatrix !== "hidden") {
        lastMatrix = "hidden";
        surfaceEl.style.visibility = "hidden";
      }
      return;
    }
    if (matrix === lastMatrix) return;
    lastMatrix = matrix;
    surfaceEl.style.visibility = "";
    surfaceEl.style.transformOrigin = "0 0";
    surfaceEl.style.willChange = "transform";
    surfaceEl.style.transform = matrix;
  };

  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const ctx = {
    container,
    anchors: {
      add: (anchor) => {
        if (!anchor) return;
        anchors.push(anchor);
      },
      list: (kind) => anchors.filter((a) => a.kind === kind),
    },
    viewpoints: {
      chosen: () => options.viewpoint ?? null,
    },
    settings: {
      get: () => options.values ?? {},
      onChange: (cb) => settingsEmitter.subscribe(cb),
    },
    quality: {
      get: (key) => {
        const q = options.quality ?? sceneDef.manifest.quality?.default ?? "medium";
        return key === "dpr" ? resolveDpr(q) : q;
      },
      onChange: (cb) => qualityEmitter.subscribe(cb),
    },
    sound: {
      setAcoustics: () => {},
    },
    host: {
      reducedMotion: Boolean(reducedMotion),
      staticMode: false,
    },
    log: {
      info: (...args) => console.info("[Scene]", ...args),
      warn: (...args) => console.warn("[Scene]", ...args),
      error: (...args) => console.error("[Scene]", ...args),
    },
    input: {
      look: () => ({ yaw: 0, pitch: 0 }),
    },
    song: {
      current: () => song,
    },
    player: {
      paused: () => Boolean(getPaused()),
    },
    music: {
      power: () => Number(getAudio()?.power) || 0,
      bands: () => ({ bass: Number(getAudio()?.bass) || 0 }),
    },
    on: (name, cb) => {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(cb);
      return () => events.get(name)?.delete(cb);
    },
    surfaces: {
      place: (_id, quad) => applySurfaceQuad(quad),
      // shortcut: sample returns null so cinema uses cover reel light; upgrade to canvas capture if dynamic screen bounce light is needed.
      sample: async () => null,
    },
    ready: () => {},
  };

  sceneDef
    .load()
    .then((factory) => {
      if (disposed) return null;
      return factory(ctx);
    })
    .then((instance) => {
      if (!instance) return;
      if (disposed) {
        instance.dispose?.();
        return;
      }
      runtime = instance;
      const viewpoints = anchors.filter((a) => a.kind === "viewpoint");
      if (viewpoints.length > 0 && typeof onViewpoints === "function") {
        onViewpoints(viewpoints);
      }
      const tick = (ms) => {
        if (disposed) return;
        const paused = Boolean(getPaused());
        if (lastPaused && !paused) emitEvent("play");
        lastPaused = paused;
        try {
          runtime.frame({ now: ms / 1000 });
        } catch (err) {
          console.error("[SceneHost] frame error", err);
          onError?.(err);
          dispose();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    })
    .catch((err) => {
      if (disposed) return;
      console.error("[SceneHost] failed to load scene", sceneDef.manifest.id, err);
      resetSurface(surfaceEl);
      onError?.(err);
    });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    try {
      runtime?.dispose?.();
    } catch (err) {
      console.warn("[SceneHost] dispose error", err);
    }
    runtime = null;
    events.clear();
    resetSurface(surfaceEl);
    onViewpoints?.(null);
  };

  return {
    updateOptions(nextOptions) {
      if (disposed) return;
      const prevQuality = options.quality;
      options = nextOptions || {};
      settingsEmitter.emit();
      if (prevQuality !== options.quality) qualityEmitter.emit();
    },
    updateSong(nextSong) {
      if (disposed) return;
      const key = `${nextSong?.trackId || ""}|${nextSong?.coverUrl || ""}`;
      if (key === lastTrackKey) return;
      lastTrackKey = key;
      song = normalizeSong(nextSong);
      emitEvent("songChange", { song });
    },
    dispose,
  };
}
