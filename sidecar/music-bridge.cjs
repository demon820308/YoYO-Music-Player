'use strict';

// Local Node.js sidecar bridging YoYO Music (Tauri/Rust) to KuGou, QQ Music, and Bodian APIs.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { URL } = require('url');
const { createLxManager } = require('./lxmusic.cjs');

// Keep third-party LX scripts from crashing the shared bridge process on async errors.
process.on('uncaughtException', (err) => {
  console.error('[yoyo-music-bridge] uncaughtException:', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[yoyo-music-bridge] unhandledRejection:', reason && reason.stack ? reason.stack : reason);
});

function parseArgs(argv) {
  const out = { port: 0, dataDir: path.join(__dirname, '..', 'data'), modulesDir: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i]) || 0;
    else if (a === '--data-dir' && argv[i + 1]) out.dataDir = argv[++i];
    else if (a === '--modules-dir' && argv[i + 1]) out.modulesDir = argv[++i];
  }
  return out;
}

const ARGS = parseArgs(process.argv.slice(2));
const SESSIONS_DIR = path.join(ARGS.dataDir, 'sessions');
fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const MODULE_ROOTS = [
  ARGS.modulesDir,
  process.env.YOYO_NODE_MODULES || '',
  path.join(__dirname, 'node_modules'),
].filter((p) => p && fs.existsSync(p));

function resolvePkgPath(pkgName) {
  for (const root of MODULE_ROOTS) {
    const full = path.join(root, pkgName);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function tryRequire(pkgName) {
  const resolved = resolvePkgPath(pkgName);
  if (!resolved) return null;
  return require(resolved);
}

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

function makeTrackId(source, key) {
  return source + '_' + crypto.createHash('md5').update(`${source}:${key}`).digest('hex');
}

function fixKuwoCover(url) {
  return String(url || '').replace(/^http:\/\/(?=[\w-]+\.kuwo\.cn\/)/, 'https://');
}

const STATUS_CACHE_TTL_MS = 45_000;
const providerStatusCache = new Map();

function clearProviderStatusCache(provider) {
  providerStatusCache.delete(provider);
}

async function resolveProviderStatusWithCache(provider, { hasCredential, fetchStatus, ttlMs = STATUS_CACHE_TTL_MS }) {
  if (!hasCredential) {
    providerStatusCache.delete(provider);
    return { loggedIn: false, user: null };
  }
  const cached = providerStatusCache.get(provider);
  if (cached?.value?.loggedIn && Date.now() - cached.at < ttlMs) {
    return cached.value;
  }
  try {
    const fresh = await fetchStatus();
    if (fresh?.loggedIn) {
      providerStatusCache.set(provider, { value: fresh, at: Date.now() });
    } else {
      providerStatusCache.delete(provider);
    }
    return fresh;
  } catch (err) {
    if (hasCredential && cached?.value?.loggedIn) return cached.value;
    throw err;
  }
}

function httpRequestJson(targetUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const lib = u.protocol === 'https:' ? https : http;
    const reqHeaders = { ...headers };
    let payload = null;
    if (body !== null && body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      reqHeaders['Content-Length'] = String(Buffer.byteLength(payload));
      if (!reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    }
    const req = lib.request(u, { method, headers: reqHeaders, timeout: timeoutMs }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total <= 4 * 1024 * 1024) chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode || 0, headers: res.headers, text, json });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

// ============================================================================
// 1. Bodian Music Adapter
// ============================================================================
const BODIAN_SESSION_FILE = path.join(SESSIONS_DIR, 'bodian.json');
let bodianApi = null;
let bodianPendingQrKey = '';
let bodianAvailable = Boolean(resolvePkgPath('bodian-music-api'));

function getBodianApi() {
  if (bodianApi) return bodianApi;
  const mod = tryRequire('bodian-music-api');
  if (!mod || typeof mod.createBodianApi !== 'function') {
    throw new Error('未找到 bodian-music-api');
  }
  let state = readJsonFile(BODIAN_SESSION_FILE, {});
  if (typeof state.deviceId !== 'string' || !/^[a-f0-9]{32}$/.test(state.deviceId)) {
    state.deviceId = crypto.randomBytes(16).toString('hex');
    writeJsonFile(BODIAN_SESSION_FILE, state);
  }
  // bodian-music-api relies on monotonic revision to guard against stale auth-required clears.
  let revision = 0;
  const sessions = {
    get revision() {
      return revision;
    },
    get: () => state.session || null,
    set: (next) => {
      state.session = next || null;
      revision += 1;
      writeJsonFile(BODIAN_SESSION_FILE, state);
    },
    clear: () => {
      state.session = null;
      revision += 1;
      writeJsonFile(BODIAN_SESSION_FILE, state);
    },
  };
  bodianApi = mod.createBodianApi({ deviceId: state.deviceId, sessions });
  return bodianApi;
}

function normalizeBodianTrack(raw) {
  if (!raw || !raw.id) return null;
  const artists = Array.isArray(raw.artists)
    ? raw.artists.map((a) => a && a.name).filter(Boolean).join(' / ')
    : String(raw.artist || '');
  const freeSign = typeof raw.freeSign === 'string' ? raw.freeSign : (typeof raw.fsig === 'string' ? raw.fsig : '');
  const remoteId = String(raw.id);
  return {
    id: makeTrackId('bodian', remoteId),
    source: 'bodian',
    title: String(raw.songName || raw.name || 'Untitled'),
    artist: artists,
    album: String(raw.album || ''),
    duration: Math.max(0, Number(raw.duration) || 0),
    cover_url: fixKuwoCover(raw.albumPic || ''),
    has_lyrics: true,
    vip: false,
    meta: { remoteId, freeSign },
  };
}

function normalizeBodianQrStatus(data) {
  const code = Number(data?.status ?? data?.code);
  if (code === 200 || data?.state === 'confirmed' || data?.loggedIn === true) {
    return { status: 'confirmed', message: '登录成功' };
  }
  if (code === 800 || data?.state === 'expired') return { status: 'expired', message: '二维码已过期，请刷新' };
  if (code === 802 || data?.state === 'scanned') return { status: 'scanned', message: '已扫码，请在手机上确认' };
  if (data?.state === 'waiting' || code === 801) return { status: 'waiting', message: '请使用波点音乐扫码' };
  return { status: String(data?.state || 'waiting'), message: String(data?.message || data?.msg || '等待扫码…') };
}

function formatBodianLyrics(payload) {
  if (!payload) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload.mainText === 'string' && payload.mainText.trim()) return payload.mainText;
  if (typeof payload.wordByWordText === 'string' && payload.wordByWordText.trim()) return payload.wordByWordText;
  if (typeof payload.lrc === 'string' && payload.lrc.trim()) return payload.lrc;
  if (typeof payload.lyric === 'string' && payload.lyric.trim()) return payload.lyric;
  if (Array.isArray(payload.lines) && payload.lines.length) {
    return payload.lines
      .map((l) => {
        if (typeof l === 'string') return l;
        const ms = Number(l.time ?? l.startMs ?? l.start ?? 0);
        const sec = Math.max(0, Math.floor(ms / 1000));
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        const cc = String(Math.floor((ms % 1000) / 10)).padStart(2, '0');
        return `[${mm}:${ss}.${cc}]${l.text ?? l.content ?? l.value ?? ''}`;
      })
      .join('\n');
  }
  return '';
}

async function handleBodian(subpath, method, query, body) {
  const api = getBodianApi();
  if (subpath === '/status' && method === 'GET') {
    try {
      return await resolveProviderStatusWithCache('bodian', {
        hasCredential: true,
        fetchStatus: async () => {
          const res = await api.request('login_status');
          if (!res.ok) {
            const msg = String(res.error?.message || '');
            if (/timeout|timed out|network|econn|enotfound|fetch/i.test(msg)) {
              throw new Error(msg || '波点登录态检查超时');
            }
            return { loggedIn: false, user: null, error: msg || undefined };
          }
          const u = res.data?.userInfo || res.data?.user || res.data;
          const loggedIn = Boolean(res.data?.loggedIn ?? res.data?.isLoggedIn ?? (u && (u.uid || u.id)));
          return {
            loggedIn,
            user: loggedIn
              ? {
                  id: String(u.uid ?? u.id ?? ''),
                  nickname: String(u.nickname || u.name || '波点用户'),
                  avatarUrl: fixKuwoCover(u.avatarUrl || u.headImg || ''),
                  isVip: null,
                  vipLabel: '',
                }
              : null,
          };
        },
      });
    } catch (err) {
      return { loggedIn: false, user: null, error: err?.message };
    }
  }
  if (subpath === '/qr/start' && method === 'POST') {
    if (bodianPendingQrKey) {
      await api.request('login_qr_cancel', { key: bodianPendingQrKey }).catch(() => {});
      bodianPendingQrKey = '';
    }
    const keyRes = await api.request('login_qr_key');
    if (!keyRes.ok) throw new Error(keyRes.error?.message || '获取二维码 key 失败');
    const key = String(keyRes.data?.key || keyRes.data?.unikey || keyRes.data?.qrKey || keyRes.data?.token || '');
    const createRes = await api.request('login_qr_create', { key });
    if (!createRes.ok) throw new Error(createRes.error?.message || '生成二维码失败');
    const qrImg = String(
      createRes.data?.imageUrl || createRes.data?.qrimg || createRes.data?.qrImg || createRes.data?.base64 || createRes.data?.url || ''
    );
    bodianPendingQrKey = key;
    return { key, qrImg };
  }
  if (subpath === '/qr/check' && method === 'GET') {
    const key = query.get('key') || '';
    const res = await api.request('login_qr_check', { key });
    if (!res.ok) {
      if (res.error?.code === 'expired') return { status: 'expired', message: '二维码已过期' };
      return { status: 'waiting', message: res.error?.message || '等待扫码…' };
    }
    const normalized = normalizeBodianQrStatus(res.data);
    if ((normalized.status === 'confirmed' || normalized.status === 'expired') && bodianPendingQrKey === key) {
      bodianPendingQrKey = '';
    }
    if (normalized.status === 'confirmed') clearProviderStatusCache('bodian');
    return normalized;
  }
  if (subpath === '/logout' && method === 'POST') {
    bodianPendingQrKey = '';
    clearProviderStatusCache('bodian');
    await api.request('logout');
    return { ok: true };
  }
  if (subpath === '/search' && method === 'GET') {
    const q = (query.get('q') || '').trim();
    if (!q) return { tracks: [], page: 1, limit: 30, hasMore: false };
    const limit = Math.min(50, Math.max(1, Number(query.get('limit')) || 30));
    const page = Math.max(1, Math.floor(Number(query.get('page')) || 1));
    const res = await api.request('search', { query: q, limit, offset: (page - 1) * limit });
    if (!res.ok) throw new Error(res.error?.message || '波点搜索失败');
    const list = Array.isArray(res.data?.resultList) ? res.data.resultList : [];
    const tracks = list.map(normalizeBodianTrack).filter(Boolean);
    return { tracks, page, limit, hasMore: tracks.length >= Math.min(limit, 10) };
  }
  if (subpath === '/playlists' && method === 'GET') {
    const playlists = [];
    const seen = new Set();
    const likedRes = await api.request('liked_songs', { limit: 1, offset: 0 }).catch(() => null);
    if (likedRes?.ok) {
      playlists.push({
        id: '__liked__',
        name: '我喜欢的音乐',
        coverUrl: '',
        trackCount: Number(likedRes.data?.total ?? 0),
        meta: { liked: true },
      });
    }
    const res = await api.request('user_playlists', { limit: 100, offset: 0 });
    if (!res.ok) throw new Error(res.error?.message || '获取波点歌单失败');
    const toList = (v) => (Array.isArray(v) ? v : (Array.isArray(v?.playLists) ? v.playLists : (Array.isArray(v?.list) ? v.list : (Array.isArray(v?.resultList) ? v.resultList : []))));
    const groups = [
      { items: toList(res.data?.owned), defaultSource: 5 },
      { items: toList(res.data?.collected), defaultSource: 4 },
    ];
    if (!groups[0].items.length && !groups[1].items.length) {
      groups.push({ items: toList(res.data), defaultSource: 5 });
    }
    for (const { items, defaultSource } of groups) {
      for (const p of items) {
        if (!p || !p.id) continue;
        const id = String(p.id);
        if (seen.has(id)) continue;
        seen.add(id);
        const source = Number(p.sourceType ?? (p.isOwned ? 5 : defaultSource));
        playlists.push({
          id,
          name: String(p.name || '未命名歌单'),
          coverUrl: fixKuwoCover(p.pic || p.coverUrl || ''),
          trackCount: Number(p.musicCount ?? p.musicCnt ?? p.total ?? 0),
          meta: { source },
        });
      }
    }
    return { playlists };
  }
  if (subpath === '/playlist/tracks' && method === 'GET') {
    const id = query.get('id') || '';
    if (id === '__liked__') {
      const res = await api.request('liked_songs', { limit: 100, offset: 0 });
      if (!res.ok) throw new Error(res.error?.message || '获取喜欢列表失败');
      const list = Array.isArray(res.data?.list) ? res.data.list : (Array.isArray(res.data?.resultList) ? res.data.resultList : []);
      return { tracks: list.map(normalizeBodianTrack).filter(Boolean) };
    }
    const source = Number(query.get('source')) || 5;
    const res = await api.request('playlist_tracks', { id, source, limit: 100, offset: 0 });
    if (!res.ok) throw new Error(res.error?.message || '获取歌单曲目失败');
    const list = Array.isArray(res.data?.list) ? res.data.list : (Array.isArray(res.data?.resultList) ? res.data.resultList : (Array.isArray(res.data?.musicList) ? res.data.musicList : []));
    return { tracks: list.map(normalizeBodianTrack).filter(Boolean) };
  }
  if (subpath === '/audio' && method === 'POST') {
    const remoteId = String(body.remoteId || '');
    const freeSign = String(body.freeSign || '');
    for (const quality of ['high', 'standard']) {
      const res = await api.request('audio', { id: remoteId, quality, freeSign });
      if (res.ok && res.data?.url) {
        return { url: String(res.data.url), preview: Boolean(res.data.preview) };
      }
    }
    throw new Error('未能获取波点播放地址（可能需要登录或 VIP）');
  }
  if (subpath === '/lyrics' && method === 'GET') {
    const res = await api.request('lyrics', { id: query.get('id') || '' });
    if (!res.ok) return { lyrics: '' };
    return { lyrics: formatBodianLyrics(res.data) };
  }
  throw new Error('Unknown Bodian route');
}

// ============================================================================
// 2. KuGou Music Adapter
// ============================================================================
const KUGOU_SESSION_FILE = path.join(SESSIONS_DIR, 'kugou.json');
let kugouApi = null;
let kugouCookies = readJsonFile(KUGOU_SESSION_FILE, {});
let kugouAvailable = Boolean(resolvePkgPath('kugoumusicapi'));

function getKugouApi() {
  if (kugouApi) return kugouApi;
  process.env.platform = 'lite';
  const mod = tryRequire('kugoumusicapi');
  if (!mod) throw new Error('未找到 kugoumusicapi');
  kugouApi = mod;
  return kugouApi;
}

// Pass an object instead of "; "-joined string: kugoumusicapi's cookieToJson does not trim keys after ';'.
function kugouCookieObject(source = kugouCookies) {
  const out = {};
  for (const [k, v] of Object.entries(source || {})) {
    if (v !== undefined && v !== null && String(v) !== '') out[k] = String(v);
  }
  return out;
}

function mergeKugouCookies(res) {
  let changed = false;
  const setCookie = res?.cookie || res?.headers?.['set-cookie'];
  const list = Array.isArray(setCookie) ? setCookie : (typeof setCookie === 'string' ? [setCookie] : []);
  for (const raw of list) {
    const pair = String(raw).split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (['token', 'userid', 'user_id', 'dfid', 'vip_token', 'vip_type', 't1'].includes(k) && v) {
        kugouCookies[k] = v;
        changed = true;
      }
    }
  }
  const d = res?.body?.data || res?.data;
  if (d && typeof d === 'object') {
    for (const k of ['token', 'userid', 'dfid', 'vip_token', 'vip_type', 't1']) {
      if (d[k] !== undefined && d[k] !== null && String(d[k]) !== '') {
        kugouCookies[k] = String(d[k]);
        changed = true;
      }
    }
  }
  if (changed) writeJsonFile(KUGOU_SESSION_FILE, kugouCookies);
}

async function callKugou(fnName, params = {}) {
  const api = getKugouApi();
  if (typeof api[fnName] !== 'function') throw new Error(`KuGou API 缺少方法: ${fnName}`);
  const res = await api[fnName]({ ...params, cookie: kugouCookieObject() });
  mergeKugouCookies(res);
  return res?.body ?? res;
}

const KUGOU_DEVICE_KEYS = ['dfid', 'KUGOU_API_PLATFORM', 'KUGOU_API_GUID', 'KUGOU_API_MID', 'KUGOU_API_DEV', 'KUGOU_API_MAC', 'KUGOU_API_WEBGL'];

function ensureKugouDeviceCookies() {
  let changed = false;
  if (!kugouCookies.KUGOU_API_GUID) {
    kugouCookies.KUGOU_API_GUID = crypto.createHash('md5').update(crypto.randomUUID()).digest('hex');
    changed = true;
  }
  if (!kugouCookies.KUGOU_API_MID) {
    const pkgDir = resolvePkgPath('kugoumusicapi');
    let mid = '';
    if (pkgDir) {
      try {
        const { calculateMid } = require(path.join(pkgDir, 'util', 'util'));
        mid = String(calculateMid(kugouCookies.KUGOU_API_GUID) || '');
      } catch {}
    }
    if (!mid) mid = BigInt('0x' + crypto.createHash('md5').update(kugouCookies.KUGOU_API_GUID).digest('hex')).toString(10);
    kugouCookies.KUGOU_API_MID = mid;
    changed = true;
  }
  if (!kugouCookies.KUGOU_API_DEV) {
    kugouCookies.KUGOU_API_DEV = crypto.randomBytes(5).toString('hex').toUpperCase();
    changed = true;
  }
  if (!kugouCookies.KUGOU_API_MAC) {
    kugouCookies.KUGOU_API_MAC = '02:00:00:00:00:00';
    changed = true;
  }
  if (!kugouCookies.KUGOU_API_WEBGL) {
    kugouCookies.KUGOU_API_WEBGL = crypto.randomBytes(16).toString('hex');
    changed = true;
  }
  if (!kugouCookies.KUGOU_API_PLATFORM) {
    kugouCookies.KUGOU_API_PLATFORM = 'lite';
    changed = true;
  }
  if (changed) writeJsonFile(KUGOU_SESSION_FILE, kugouCookies);
}

async function ensureKugouDfid() {
  ensureKugouDeviceCookies();
  if (kugouCookies.dfid) return;
  try {
    await callKugou('register_dev', {});
  } catch {}
}

function fixKugouCover(url) {
  return String(url || '')
    .replace('{size}', '400')
    .replace(/^http:\/\//, 'https://');
}

function normalizeKugouTrack(raw) {
  if (!raw) return null;
  const hash = String(raw.FileHash || raw.hash || raw.HQFileHash || raw.SQFileHash || '').toUpperCase();
  if (!hash) return null;
  const title = String(raw.OriSongName || raw.SongName || raw.songname || raw.songname_original || raw.name || raw.FileName || raw.filename || 'Untitled').replace(/<[^>]+>/g, '');
  const artist = String(raw.SingerName || raw.singername || raw.author_name || '').replace(/<[^>]+>/g, '');
  const album = String(raw.AlbumName || raw.album_name || '').replace(/<[^>]+>/g, '');
  const duration = Number(raw.Duration ?? raw.duration ?? (raw.timelength ? raw.timelength / 1000 : 0)) || 0;
  const coverRaw = raw.Image || raw.img || raw.album_img || raw.trans_param?.union_cover || '';
  const albumId = String(raw.AlbumID || raw.album_id || '');
  const albumAudioId = String(raw.AlbumAudioID || raw.album_audio_id || raw.MixSongID || '');
  const priv = Number(raw.privilege ?? raw.Privilege ?? 0);
  const payType = Number(raw.pay_type ?? raw.pay_type_320 ?? 0);
  const failProc = Number(raw.fail_process ?? 0);
  const vip = priv === 8 || priv === 10 || payType === 3 || failProc === 4;
  return {
    id: makeTrackId('kugou', hash),
    source: 'kugou',
    title,
    artist,
    album,
    duration,
    cover_url: fixKugouCover(coverRaw),
    has_lyrics: true,
    vip,
    meta: { hash, albumId, albumAudioId },
  };
}

async function kugouAnonymousSearch(q, limit, page = 1) {
  const url = `http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(q)}&page=${page}&pagesize=${limit}&showtype=1`;
  const resp = await httpRequestJson(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' },
  });
  const list = resp.json?.data?.info;
  return Array.isArray(list) ? list.map(normalizeKugouTrack).filter(Boolean) : [];
}

async function handleKugou(subpath, method, query, body) {
  await ensureKugouDfid();
  if (subpath === '/status' && method === 'GET') {
    return resolveProviderStatusWithCache('kugou', {
      hasCredential: Boolean(kugouCookies.token && kugouCookies.userid),
      fetchStatus: async () => {
        try {
          const res = await callKugou('user_detail', {});
          const d = res?.data || res;
          const vipType = Number(d?.vip_type ?? d?.vipType ?? kugouCookies.vip_type ?? 0);
          const isVip = Boolean(d?.is_vip === 1 || d?.is_vip === true || vipType > 0);
          return {
            loggedIn: true,
            user: {
              id: String(d?.userid || kugouCookies.userid),
              nickname: String(d?.nickname || d?.username || '酷狗用户'),
              avatarUrl: fixKugouCover(d?.pic || ''),
              isVip,
              vipLabel: isVip ? 'VIP' : '',
            },
          };
        } catch (err) {
          // Upstream explicit error_code means rejected/expired credentials, not a transient network glitch.
          if (err?.body && typeof err.body.error_code === 'number' && err.body.error_code !== 0) {
            return { loggedIn: false, user: null, error: String(err.body.error_msg || err.body.msg || '酷狗登录态已失效') };
          }
          const fallbackVip = Number(kugouCookies.vip_type || 0) > 0;
          return {
            loggedIn: Boolean(kugouCookies.token),
            user: {
              id: String(kugouCookies.userid),
              nickname: '酷狗用户',
              avatarUrl: '',
              isVip: kugouCookies.vip_type !== undefined ? fallbackVip : null,
              vipLabel: fallbackVip ? 'VIP' : '',
            },
          };
        }
      },
    });
  }
  if (subpath === '/qr/start' && method === 'POST') {
    const kRes = await callKugou('login_qr_key', {});
    const kData = kRes?.data || kRes;
    const key = String(kData?.qrcode || kData?.qrkey || kData?.key || '');
    if (!key) throw new Error('获取酷狗二维码 key 失败');
    const cRes = await callKugou('login_qr_create', { key, qrimg: true });
    const cData = cRes?.data || cRes;
    const qrImg = String(cData?.qrcode_img || cData?.qrimg || cData?.base64 || cData?.qrcode || '');
    return { key, qrImg };
  }
  if (subpath === '/qr/check' && method === 'GET') {
    const key = query.get('key') || '';
    const res = await callKugou('login_qr_check', { key, qrcode: key });
    const d = res?.data || res;
    const status = Number(d?.status ?? res?.status);
    if (status === 4) {
      if (d?.token) kugouCookies.token = String(d.token);
      if (d?.userid) kugouCookies.userid = String(d.userid);
      writeJsonFile(KUGOU_SESSION_FILE, kugouCookies);
      clearProviderStatusCache('kugou');
      return { status: 'confirmed', message: '登录成功' };
    }
    if (status === 0) return { status: 'expired', message: '二维码已过期，请刷新' };
    if (status === 2) return { status: 'scanned', message: '已扫码，请在酷狗 App 确认' };
    return { status: 'waiting', message: '请使用酷狗音乐 App 扫码' };
  }
  if (subpath === '/logout' && method === 'POST') {
    const next = {};
    for (const k of KUGOU_DEVICE_KEYS) {
      if (kugouCookies[k]) next[k] = kugouCookies[k];
    }
    kugouCookies = next;
    writeJsonFile(KUGOU_SESSION_FILE, kugouCookies);
    clearProviderStatusCache('kugou');
    return { ok: true };
  }
  if (subpath === '/search' && method === 'GET') {
    const q = (query.get('q') || '').trim();
    if (!q) return { tracks: [], page: 1, limit: 30, hasMore: false };
    const limit = Math.min(50, Math.max(1, Number(query.get('limit')) || 30));
    const page = Math.max(1, Math.floor(Number(query.get('page')) || 1));
    try {
      const res = await callKugou('search', { keywords: q, pagesize: limit, page });
      const lists = res?.data?.lists || res?.data?.info;
      if (Array.isArray(lists) && lists.length) {
        const tracks = lists.map(normalizeKugouTrack).filter(Boolean);
        return { tracks, page, limit, hasMore: tracks.length >= Math.min(limit, 10) };
      }
    } catch {}
    const tracks = await kugouAnonymousSearch(q, limit, page);
    return { tracks, page, limit, hasMore: tracks.length >= Math.min(limit, 10) };
  }
  if (subpath === '/playlists' && method === 'GET') {
    const res = await callKugou('user_playlist', { pagesize: 100, page: 1 });
    const info = res?.data?.info;
    const playlists = Array.isArray(info)
      ? info.map((p) => ({
          id: String(p.global_collection_id || p.listid || p.id || ''),
          name: String(p.name || '未命名歌单'),
          coverUrl: fixKugouCover(p.pic || ''),
          trackCount: Number(p.count || 0),
          meta: { listid: p.listid },
        })).filter((p) => p.id)
      : [];
    return { playlists };
  }
  if (subpath === '/playlist/tracks' && method === 'GET') {
    const id = query.get('id') || '';
    const res = await callKugou('playlist_track_all', { id, pagesize: 100, page: 1 });
    const songs = res?.data?.songs || res?.data?.info;
    const tracks = Array.isArray(songs) ? songs.map(normalizeKugouTrack).filter(Boolean) : [];
    return { tracks };
  }
  if (subpath === '/audio' && method === 'POST') {
    const hash = String(body.hash || '').trim();
    const albumId = String(body.albumId || '');
    const albumAudioId = String(body.albumAudioId || '');
    const extractUrl = (res) => {
      const d = res?.data || res;
      if (Array.isArray(d?.url) && d.url[0]) return String(d.url[0]);
      if (typeof d?.url === 'string' && d.url) return d.url;
      if (Array.isArray(res?.url) && res.url[0]) return String(res.url[0]);
      if (typeof res?.url === 'string' && res.url) return res.url;
      return '';
    };
    if (kugouCookies.vip_token) {
      try {
        const res = await callKugou('song_url_new', { hash: hash.toLowerCase(), album_id: albumId, album_audio_id: albumAudioId });
        const u = extractUrl(res);
        if (u) return { url: u };
      } catch {}
    }
    for (const q of ['320', '128']) {
      try {
        const res = await callKugou('song_url', { hash, quality: q, album_id: albumId, album_audio_id: albumAudioId });
        const u = extractUrl(res);
        if (u) return { url: u };
      } catch {}
    }
    try {
      const res = await callKugou('song_url', { hash, quality: '128', album_id: albumId, album_audio_id: albumAudioId, ppage_id: '356753938' });
      const u = extractUrl(res);
      if (u) return { url: u };
    } catch {}
    // Legacy public fallback
    const legacy = await httpRequestJson(`https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`);
    const lu = legacy.json?.url;
    if (typeof lu === 'string' && lu) return { url: lu };
    throw new Error('未能获取酷狗播放地址（可能需要登录或 VIP）');
  }
  if (subpath === '/lyrics' && method === 'GET') {
    const hash = query.get('hash') || '';
    const title = query.get('title') || '';
    try {
      const sr = await callKugou('search_lyric', { hash, keywords: title, man: 'yes' });
      const cand = Array.isArray(sr?.candidates) ? sr.candidates[0] : (Array.isArray(sr?.data?.candidates) ? sr.data.candidates[0] : null);
      if (!cand) return { lyrics: '' };
      const lr = await callKugou('lyric', { id: cand.id, accesskey: cand.accesskey, fmt: 'lrc', decode: true });
      const txt = lr?.decodeContent || (lr?.content ? Buffer.from(lr.content, 'base64').toString('utf8') : '');
      return { lyrics: String(txt || '') };
    } catch {
      return { lyrics: '' };
    }
  }
  throw new Error('Unknown KuGou route');
}

// ============================================================================
// 3. QQ Music Adapter (lazy embedded server)
// ============================================================================
const QQ_SESSION_FILE = path.join(SESSIONS_DIR, 'qq-session.json');
const QQ_AUTH_SESSION_FILE = path.join(SESSIONS_DIR, 'qq-auth-sessions.enc.json');
const QQ_DEVICE_FILE = path.join(SESSIONS_DIR, 'qq-device.json');
const QQ_SESSION_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
let qqSessionState = readJsonFile(QQ_SESSION_FILE, { token: '', secret: '' });
if (!qqSessionState || typeof qqSessionState !== 'object') qqSessionState = { token: '', secret: '' };
let qqPendingQrKey = '';
let qqPendingQrChannel = 'qq';
let qqRefreshTimer = null;
let qqRefreshInFlight = null;
let qqRefreshLastAt = 0;
let qqRefreshUnsupported = false;
let qq401CheckInFlight = null;
let qqAvailable = Boolean(resolvePkgPath('@yakult-green-tea/qq-music-api'));
let qqPort = 0;
let qqStartPromise = null;

function ensureQqSessionSecret() {
  if (typeof qqSessionState.secret === 'string' && qqSessionState.secret.length >= 32) {
    return qqSessionState.secret;
  }
  qqSessionState.secret = crypto.randomBytes(32).toString('hex');
  writeJsonFile(QQ_SESSION_FILE, qqSessionState);
  return qqSessionState.secret;
}

function saveQqSessionToken(token) {
  const next = String(token || '').trim();
  if (qqSessionState.token === next) return;
  qqSessionState.token = next;
  writeJsonFile(QQ_SESSION_FILE, qqSessionState);
}

function extractQqSessionToken(resp) {
  const candidates = [];
  if (typeof resp?.json?.cookie === 'string') candidates.push(resp.json.cookie);
  if (typeof resp?.json?.data?.cookie === 'string') candidates.push(resp.json.data.cookie);
  const setCookie = resp?.headers?.['set-cookie'];
  if (Array.isArray(setCookie)) candidates.push(...setCookie);
  else if (typeof setCookie === 'string') candidates.push(setCookie);
  for (const raw of candidates) {
    for (const part of String(raw).split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0 && part.slice(0, idx).trim() === 'qqmusic_session') {
        const val = part.slice(idx + 1).trim();
        if (val) return val;
      }
    }
  }
  return '';
}

function parseQqLoginStatus(json) {
  const d = json?.data ?? json;
  const profile = d?.profile || d?.user || null;
  if (!profile || typeof profile !== 'object') return { loggedIn: false, user: null };
  const info = profile.info && typeof profile.info === 'object' ? profile.info : null;
  const id = String(profile.str_musicid || profile.musicid || profile.uin || profile.id || profile.userid || '');
  const nickname = String(info?.nick || info?.nickname || profile.nickname || profile.nick || profile.name || '');
  const avatarUrl = String(info?.headurl || info?.avatarUrl || profile.avatarUrl || profile.headurl || profile.avatar || '');
  const loggedIn = Boolean(id || nickname);
  return {
    loggedIn,
    user: loggedIn ? { id, nickname: nickname || 'QQ音乐用户', avatarUrl } : null,
  };
}

async function ensureQqServer() {
  if (qqPort) return qqPort;
  if (qqStartPromise) return qqStartPromise;
  qqStartPromise = (async () => {
    const resolved = resolvePkgPath('@yakult-green-tea/qq-music-api');
    if (!resolved) throw new Error('未找到 @yakult-green-tea/qq-music-api');
    const port = await findFreePort();
    const secret = ensureQqSessionSecret();
    const prevPort = process.env.PORT;
    const prevAuthState = process.env.QQ_AUTH_STATE_PATH;
    const prevSessionPath = process.env.QQ_AUTH_SESSION_PATH;
    const prevSessionSecret = process.env.QQ_SESSION_SECRET;
    process.env.PORT = String(port);
    process.env.QQ_AUTH_STATE_PATH = QQ_DEVICE_FILE;
    process.env.QQ_AUTH_SESSION_PATH = QQ_AUTH_SESSION_FILE;
    process.env.QQ_SESSION_SECRET = secret;
    let mod;
    try {
      mod = require(resolved);
    } finally {
      if (prevPort === undefined) delete process.env.PORT; else process.env.PORT = prevPort;
      if (prevAuthState === undefined) delete process.env.QQ_AUTH_STATE_PATH; else process.env.QQ_AUTH_STATE_PATH = prevAuthState;
      if (prevSessionPath === undefined) delete process.env.QQ_AUTH_SESSION_PATH; else process.env.QQ_AUTH_SESSION_PATH = prevSessionPath;
      if (prevSessionSecret === undefined) delete process.env.QQ_SESSION_SECRET; else process.env.QQ_SESSION_SECRET = prevSessionSecret;
    }
    const server = mod?.server || mod?.default?.server;
    if (server && !server.listening) {
      await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
      });
    }
    if (server) server.on('error', (err) => console.warn('[QQ API]', err.message));
    qqPort = port;
    return qqPort;
  })();
  try {
    return await qqStartPromise;
  } catch (err) {
    qqStartPromise = null;
    throw err;
  }
}

async function qqFetch(endpoint, { method = 'GET', query = {}, body = null, headers = {} } = {}) {
  const port = await ensureQqServer();
  const u = new URL(`http://127.0.0.1:${port}${endpoint}`);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && String(v) !== '') u.searchParams.set(k, String(v));
  }
  const reqHeaders = { ...headers };
  if (qqSessionState.token && !reqHeaders['x-qq-session']) {
    reqHeaders['x-qq-session'] = qqSessionState.token;
  }
  const resp = await httpRequestJson(u.toString(), { method, headers: reqHeaders, body, timeoutMs: 12000 });
  return resp;
}

function normalizeQqTrack(raw) {
  if (!raw) return null;
  const songmid = String(raw.mid || raw.songmid || raw.song_mid || '');
  const songid = String(raw.id || raw.songid || raw.song_id || '');
  const key = songmid || songid;
  if (!key) return null;
  const title = String(raw.title || raw.name || raw.songname || 'Untitled');
  const singers = Array.isArray(raw.singer)
    ? raw.singer.map((s) => s && s.name).filter(Boolean).join(' / ')
    : String(raw.artist || raw.singerName || '');
  const album = String(raw.album?.name || raw.album?.title || raw.albumname || '');
  const albummid = String(raw.album?.mid || raw.albummid || '');
  const duration = Number(raw.interval ?? raw.duration ?? 0) || 0;
  const coverUrl = albummid
    ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albummid}.jpg`
    : '';
  const payPlay = Number(raw.pay?.pay_play ?? raw.pay?.payplay ?? 0);
  const vip = payPlay === 1 || Number(raw.vip) === 1;
  return {
    id: makeTrackId('qq', key),
    source: 'qq',
    title,
    artist: singers,
    album,
    duration,
    cover_url: coverUrl,
    has_lyrics: true,
    vip,
    meta: { songmid, songid, albummid },
  };
}

function parseQqVipStatus(json) {
  const d = json?.data && typeof json.data === 'object' ? json.data : json;
  if (!d || typeof d !== 'object') return { isVip: null, vipLabel: '' };
  const level = String(d.vipLevel || '').toLowerCase();
  if (level === 'super') return { isVip: true, vipLabel: 'SVIP' };
  if (level === 'green') return { isVip: true, vipLabel: 'VIP' };
  if (level === 'free') return { isVip: false, vipLabel: '' };
  if (typeof d.isVip === 'boolean') return { isVip: d.isVip, vipLabel: d.isVip ? 'VIP' : '' };
  return { isVip: null, vipLabel: '' };
}

async function qqAnonymousSearch(q, limit, page = 1) {
  const payload = {
    comm: { ct: 19, cv: 1859, uin: '0' },
    req: {
      method: 'DoSearchForQQMusicDesktop',
      module: 'music.search.SearchCgiService',
      param: { grp: 1, num_per_page: limit, page_num: page, query: q, search_type: 7 },
    },
  };
  const resp = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      Referer: 'https://y.qq.com/',
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const json = await resp.json().catch(() => null);
  const list = json?.req?.data?.body?.song?.list;
  return Array.isArray(list) ? list.map(normalizeQqTrack).filter(Boolean) : [];
}

function stopQqSessionRefresh() {
  if (qqRefreshTimer) clearInterval(qqRefreshTimer);
  qqRefreshTimer = null;
  qqRefreshLastAt = 0;
}

async function refreshQqSessionOnce() {
  if (qqRefreshUnsupported || !qqSessionState.token) return;
  const sent = qqSessionState.token;
  qqRefreshLastAt = Date.now();
  try {
    const resp = await qqFetch('/login/refresh', { method: 'POST' });
    if (resp.status === 404) {
      qqRefreshUnsupported = true;
      return;
    }
    if (resp.status >= 200 && resp.status < 300) {
      const data = resp.json?.data || resp.json;
      if (data?.rotated === true) {
        const nextToken = String(data.token || '').trim();
        if (nextToken && !/[;\s]/.test(nextToken) && qqSessionState.token === sent) {
          saveQqSessionToken(nextToken);
        }
      }
    }
  } catch (err) {
    console.warn('[QQ API] session refresh failed:', err?.message || err);
  }
}

function refreshQqSession() {
  if (!qqRefreshInFlight) {
    qqRefreshInFlight = refreshQqSessionOnce().finally(() => {
      qqRefreshInFlight = null;
    });
  }
  return qqRefreshInFlight;
}

function scheduleQqSessionRefresh() {
  if (!qqRefreshTimer) {
    qqRefreshTimer = setInterval(() => {
      if (!qqSessionState.token) {
        stopQqSessionRefresh();
        return;
      }
      void refreshQqSession();
    }, QQ_SESSION_REFRESH_INTERVAL_MS);
    if (typeof qqRefreshTimer.unref === 'function') qqRefreshTimer.unref();
  }
  if (Date.now() - qqRefreshLastAt >= QQ_SESSION_REFRESH_INTERVAL_MS) {
    void refreshQqSession();
  }
}

function verifyQqSessionOn401() {
  const sent = qqSessionState.token;
  if (!sent) return Promise.resolve();
  if (!qq401CheckInFlight) {
    qq401CheckInFlight = (async () => {
      try {
        const resp = await qqFetch('/login/status');
        if (resp.status === 200 && !parseQqLoginStatus(resp.json).loggedIn && qqSessionState.token === sent) {
          saveQqSessionToken('');
          stopQqSessionRefresh();
          clearProviderStatusCache('qq');
        }
      } catch {
        // Ignore transient status failures; keep session until confirmed invalid.
      } finally {
        qq401CheckInFlight = null;
      }
    })();
  }
  return qq401CheckInFlight;
}

function parseQqQrCheckResponse(resp, channel = 'qq') {
  const d = resp?.json?.data || resp?.json || {};
  const state = String(d?.state || d?.status || '');
  const code = Number(d?.code ?? resp?.json?.code);
  if (state === 'confirmed' || state === 'success' || state === 'authorized' || code === 803 || d?.loggedIn === true) {
    return { status: 'confirmed', message: '登录成功' };
  }
  if (state === 'scanned' || code === 802) {
    return { status: 'scanned', message: '已扫码，请在手机上确认' };
  }
  const hint = d?.failureHint || resp?.json?.failureHint || null;
  const hintKey = typeof hint?.key === 'string' ? hint.key : '';
  if (state === 'expired' || code === 800 || hint) {
    const retryAfterMs = Number(d?.retryAfterMs ?? resp?.json?.retryAfterMs ?? 0) || 0;
    const upstreamCode = d?.upstreamCode ?? resp?.json?.upstreamCode;
    const rawMsg = String(hint?.message || d?.message || '').trim();
    if (hintKey === 'login.rate-limited') {
      return { status: 'failed', reason: 'rate-limited', retryAfterMs, message: '登录过于频繁，请稍后再试' };
    }
    if (hintKey === 'login.wrong-scan-app' && channel !== 'qqmusic') {
      return {
        status: 'failed',
        reason: 'wrong-scan-app',
        retryAfterMs,
        message: '扫错了 App，请使用对应客户端扫码或切换到「QQ音乐」通道',
      };
    }
    if (hintKey === 'login.account-banned') {
      return { status: 'failed', reason: 'account-banned', retryAfterMs, message: '账号状态异常（已被封禁），无法登录' };
    }
    if (hintKey === 'login.account-restricted') {
      return { status: 'failed', reason: 'account-restricted', retryAfterMs, message: '账号登录受限，请在官方客户端确认状态' };
    }
    if (hintKey === 'login.account-binding') {
      return { status: 'failed', reason: 'account-binding', retryAfterMs, message: '账号绑定异常，请在 QQ 音乐 App 内检查登录方式' };
    }
    if (hintKey === 'login.device-limit' || /device.*(full|limit)|设备.*(满|上限)/i.test(rawMsg)) {
      return {
        status: 'failed',
        reason: 'device-limit',
        retryAfterMs,
        message: '登录设备已达上限，请在 QQ 音乐 App → 设置 → 账号与设备 中移除旧设备',
      };
    }
    if (hintKey === 'login.rejected') {
      return {
        status: 'failed',
        reason: 'rejected',
        retryAfterMs,
        message: rawMsg ? `平台拒绝登录：${rawMsg}` : '平台拒绝本次登录，请稍后重试',
      };
    }
    if (code === 800 && upstreamCode !== undefined && !hintKey) {
      return {
        status: 'failed',
        reason: 'retry-later',
        retryAfterMs,
        message: `上游要求稍后再试（错误码 ${upstreamCode}）`,
      };
    }
    return { status: 'expired', retryAfterMs, message: '二维码已过期，请刷新' };
  }
  return { status: 'waiting', message: String(d?.message || '请使用手机扫码') };
}

function buildQqQualityChain(requested) {
  const q = String(requested || '').trim().toLowerCase();
  if (q === '128' || q === '128k' || q === 'standard') return ['128'];
  if (q === '320' || q === '320k' || q === 'high' || q === 'hq') return ['320', '128'];
  return ['flac', '320', '128'];
}

async function handleQq(subpath, method, query, body) {
  if (subpath === '/status' && method === 'GET') {
    try {
      return await resolveProviderStatusWithCache('qq', {
        hasCredential: Boolean(qqSessionState.token),
        fetchStatus: async () => {
          const resp = await qqFetch('/login/status');
          const parsed = parseQqLoginStatus(resp.json);
          if (!parsed.loggedIn && resp.status === 200) {
            saveQqSessionToken('');
            stopQqSessionRefresh();
            return parsed;
          }
          if (parsed.loggedIn && parsed.user) {
            scheduleQqSessionRefresh();
            try {
              const vipResp = await qqFetch('/user/vip');
              const vipInfo = parseQqVipStatus(vipResp.json);
              parsed.user.isVip = vipInfo.isVip;
              parsed.user.vipLabel = vipInfo.vipLabel;
            } catch {
              parsed.user.isVip = null;
              parsed.user.vipLabel = '';
            }
          }
          return parsed;
        },
      });
    } catch {
      return { loggedIn: false, user: null };
    }
  }
  if (subpath === '/qr/start' && method === 'POST') {
    if (qqPendingQrKey) {
      await qqFetch('/login/qr/cancel', { query: { key: qqPendingQrKey } }).catch(() => {});
      qqPendingQrKey = '';
    }
    const channel = String(body.channel || 'qq');
    const kResp = await qqFetch('/login/qr/key', { query: { channel } });
    const kData = kResp.json?.data || kResp.json;
    const key = String(kData?.key || kData?.unikey || kData?.qrsig || kData?.sessionId || '');
    const cResp = await qqFetch('/login/qr/create', { query: { key, channel, qrimg: 'true' } });
    const cData = cResp.json?.data || cResp.json;
    const qrImg = String(cData?.qrimg || cData?.qrImg || cData?.base64 || cData?.image || cData?.url || '');
    if (!qrImg) throw new Error(cData?.message || '生成 QQ 音乐二维码失败');
    const finalKey = String(cData?.key || key);
    qqPendingQrKey = finalKey;
    qqPendingQrChannel = channel;
    return { key: finalKey, qrImg };
  }
  if (subpath === '/qr/check' && method === 'GET') {
    const key = query.get('key') || '';
    const resp = await qqFetch('/login/qr/check', { query: { key } });
    const parsed = parseQqQrCheckResponse(resp, qqPendingQrChannel);
    if (parsed.status === 'confirmed') {
      const token = extractQqSessionToken(resp);
      if (token) saveQqSessionToken(token);
      if (qqPendingQrKey === key) qqPendingQrKey = '';
      clearProviderStatusCache('qq');
      scheduleQqSessionRefresh();
    } else if (parsed.status === 'expired' || parsed.status === 'failed') {
      if (qqPendingQrKey === key) qqPendingQrKey = '';
    }
    return parsed;
  }
  if (subpath === '/logout' && method === 'POST') {
    qqPendingQrKey = '';
    stopQqSessionRefresh();
    clearProviderStatusCache('qq');
    if (qqSessionState.token) {
      await qqFetch('/logout').catch(() => {});
      saveQqSessionToken('');
    }
    return { ok: true };
  }
  if (subpath === '/search' && method === 'GET') {
    const q = (query.get('q') || '').trim();
    if (!q) return { tracks: [], page: 1, limit: 20, hasMore: false };
    const limit = Math.min(20, Math.max(1, Number(query.get('limit')) || 20));
    const page = Math.max(1, Math.floor(Number(query.get('page')) || 1));
    if (qqPort) {
      try {
        const resp = await qqFetch('/search', { query: { keyword: q, type: 'song', page, limit } });
        const items = resp.json?.items || resp.json?.data?.items;
        if (resp.status >= 200 && resp.status < 300 && Array.isArray(items) && items.length) {
          const tracks = items.map(normalizeQqTrack).filter(Boolean);
          return { tracks, page, limit, hasMore: tracks.length >= Math.min(limit, 10) };
        }
      } catch {}
    }
    const tracks = await qqAnonymousSearch(q, limit, page);
    return { tracks, page, limit, hasMore: tracks.length >= Math.min(limit, 10) };
  }
  if (subpath === '/playlists' && method === 'GET') {
    if (!qqSessionState.token) return { playlists: [] };
    const resp = await qqFetch('/user/playlist');
    if (resp.status === 401) {
      void verifyQqSessionOn401();
      return { playlists: [] };
    }
    const playlists = [{ id: '__liked__', name: '我喜欢', coverUrl: '', trackCount: 0, meta: { liked: true } }];
    const list = resp.json?.playlist || resp.json?.data?.playlist || resp.json?.items;
    if (Array.isArray(list)) {
      for (const p of list) {
        const id = String(p.tid || p.dissid || p.disstid || p.id || p.dirId || p.dirid || '');
        if (!id) continue;
        const dirid = String(p.dirId ?? p.dirid ?? '');
        playlists.push({
          id,
          name: String(p.dirName || p.diss_name || p.title || p.dissname || p.name || '未命名歌单'),
          coverUrl: String(p.bigpicUrl || p.picUrl || p.picurl || p.coverUrl || p.cover || p.imgurl || p.logo || ''),
          trackCount: Number(p.songNum ?? p.song_cnt ?? p.songnum ?? p.trackCount ?? 0),
          meta: { source: dirid },
        });
      }
    }
    return { playlists };
  }
  if (subpath === '/playlist/tracks' && method === 'GET') {
    const id = query.get('id') || '';
    const dirid = query.get('source') || '';
    if (id === '__liked__') {
      const resp = await qqFetch('/user/liked-songs', { query: { limit: 100, offset: 0 } });
      if (resp.status === 401) void verifyQqSessionOn401();
      const list = resp.json?.songs || resp.json?.items || resp.json?.data?.songs || [];
      return { tracks: (Array.isArray(list) ? list : []).map(normalizeQqTrack).filter(Boolean) };
    }
    const detailQuery = { tid: id, limit: 100, offset: 0 };
    if (/^\d+$/.test(dirid)) detailQuery.dirid = dirid;
    let resp = await qqFetch('/user/playlist-detail', { query: detailQuery }).catch(() => null);
    if (resp?.status === 401) void verifyQqSessionOn401();
    let list = resp?.json?.songs || resp?.json?.songlist || resp?.json?.items || resp?.json?.data?.songlist || resp?.json?.cdlist?.[0]?.songlist;
    if (!Array.isArray(list) || !list.length) {
      resp = await qqFetch('/getSongListDetail', { query: { disstid: id } }).catch(() => null);
      list = resp?.json?.response?.cdlist?.[0]?.songlist || resp?.json?.cdlist?.[0]?.songlist || resp?.json?.songlist || [];
    }
    return { tracks: (Array.isArray(list) ? list : []).map(normalizeQqTrack).filter(Boolean) };
  }
  if (subpath === '/audio' && method === 'POST') {
    const songmid = String(body.songmid || '');
    if (!songmid) throw new Error('缺少 QQ songmid');
    for (const quality of buildQqQualityChain(body.quality)) {
      const resp = await qqFetch('/getMusicPlay', { query: { songmid, quality, mediaId: songmid } });
      if (resp.status === 401) void verifyQqSessionOn401();
      const data = resp.json?.data || resp.json;
      // Only accept the entry matching songmid so batch responses cannot substitute another song.
      let entry = null;
      if (data?.playUrl && typeof data.playUrl === 'object') {
        entry = data.playUrl[songmid] || null;
      } else if (data && Object.prototype.hasOwnProperty.call(data, songmid)) {
        entry = data[songmid];
      } else if (typeof data?.url === 'string') {
        entry = data;
      }
      const u = typeof entry?.url === 'string' ? entry.url.trim() : '';
      if (u) {
        const isPreview = entry.preview === true || entry.isPreview === true;
        return {
          url: u,
          quality: quality === 'flac' ? 'flac' : `${quality}k`,
          platform: 'tx',
          ...(isPreview ? { preview: true } : {}),
        };
      }
    }
    throw new Error('未能获取 QQ 音乐播放地址（可能需要登录或绿钻 VIP）');
  }
  if (subpath === '/lyrics' && method === 'GET') {
    const songmid = (query.get('songmid') || '').trim();
    if (!songmid) return { lyrics: '' };
    try {
      const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=0`;
      const resp = await httpRequestJson(url, {
        headers: {
          Referer: 'https://y.qq.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        },
      });
      const b64 = resp.json?.lyric;
      const lyrics = typeof b64 === 'string' && b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
      const transB64 = resp.json?.trans;
      const tlyric = typeof transB64 === 'string' && transB64 ? Buffer.from(transB64, 'base64').toString('utf8') : '';
      return { lyrics, tlyric };
    } catch {
      return { lyrics: '', tlyric: '' };
    }
  }
  throw new Error('Unknown QQ route');
}

// ============================================================================
// NetEase Cloud Music Adapter (NeteaseCloudMusicApi)
// ============================================================================
const NETEASE_SESSION_FILE = path.join(SESSIONS_DIR, 'netease.json');
let neteaseApi = null;
let neteaseSession = readJsonFile(NETEASE_SESSION_FILE, { cookie: '', uid: '' });
let neteaseAvailable = Boolean(resolvePkgPath('NeteaseCloudMusicApi'));

function getNeteaseApi() {
  if (neteaseApi) return neteaseApi;
  const mod = tryRequire('NeteaseCloudMusicApi');
  if (!mod) throw new Error('未找到 NeteaseCloudMusicApi');
  neteaseApi = mod;
  return neteaseApi;
}

const SET_COOKIE_ATTRS = new Set(['max-age', 'expires', 'path', 'domain', 'samesite', 'secure', 'httponly', 'priority', 'version']);

function cleanNeteaseCookie(rawCookie) {
  const entries = Array.isArray(rawCookie)
    ? rawCookie.map((c) => String(c).split(';')[0])
    : String(rawCookie || '').split(';');
  const map = new Map();
  for (const raw of entries) {
    const idx = raw.indexOf('=');
    if (idx <= 0) continue;
    const k = raw.slice(0, idx).trim();
    const v = raw.slice(idx + 1).trim();
    if (!k || SET_COOKIE_ATTRS.has(k.toLowerCase())) continue;
    map.set(k, v);
  }
  return Array.from(map.entries(), ([k, v]) => `${k}=${v}`).join('; ');
}

function saveNeteaseCookie(rawCookie, uid) {
  const cookie = cleanNeteaseCookie(rawCookie);
  if (cookie) neteaseSession.cookie = cookie;
  if (uid) neteaseSession.uid = String(uid);
  writeJsonFile(NETEASE_SESSION_FILE, neteaseSession);
}

async function callNetease(fnName, params = {}) {
  const api = getNeteaseApi();
  if (typeof api[fnName] !== 'function') throw new Error(`NetEase API 缺少方法: ${fnName}`);
  const res = await api[fnName]({ ...params, cookie: neteaseSession.cookie || '' });
  return res;
}

function normalizeNeteaseTrack(s) {
  if (!s || !s.id) return null;
  const remoteId = String(s.id);
  const artists = (s.ar || s.artists || []).map((a) => a.name).filter(Boolean).join(' / ');
  const album = s.al?.name || s.album?.name || '';
  const coverRaw = s.al?.picUrl || s.album?.picUrl || '';
  const fee = Number(s.fee ?? 0);
  return {
    id: makeTrackId('netease', remoteId),
    source: 'netease',
    title: String(s.name || 'Untitled'),
    artist: String(artists),
    album: String(album),
    duration: Number(s.dt || s.duration || 0) / 1000,
    cover_url: String(coverRaw).replace(/^http:\/\//, 'https://'),
    has_lyrics: true,
    vip: fee === 1,
    paid: fee === 4,
    meta: { remoteId },
  };
}

async function handleNetease(subpath, method, query, body) {
  if (subpath === '/status' && method === 'GET') {
    try {
      return await resolveProviderStatusWithCache('netease', {
        hasCredential: Boolean(neteaseSession.cookie),
        fetchStatus: async () => {
          const res = await callNetease('login_status', { timestamp: Date.now() });
          const profile = res?.body?.data?.profile;
          const account = res?.body?.data?.account;
          const uid = profile?.userId || (!account?.anonimousUser ? account?.id : '') || '';
          if (!uid || !profile) return { loggedIn: false, user: null };
          if (String(uid) !== neteaseSession.uid) saveNeteaseCookie('', uid);
          const isVip = Number(profile?.vipType || 0) > 0 || Number(account?.vipType || 0) > 0;
          return {
            loggedIn: true,
            user: {
              id: String(uid),
              nickname: String(profile?.nickname || '网易云用户'),
              avatarUrl: String(profile?.avatarUrl || '').replace(/^http:\/\//, 'https://'),
              isVip,
              vipLabel: isVip ? 'VIP' : '',
            },
          };
        },
      });
    } catch {
      return { loggedIn: false, user: null };
    }
  }
  if (subpath === '/qr/start' && method === 'POST') {
    const keyRes = await callNetease('login_qr_key', { timestamp: Date.now() });
    const key = String(keyRes?.body?.data?.unikey || '');
    if (!key) throw new Error('获取网易云二维码 key 失败');
    const createRes = await callNetease('login_qr_create', { key, qrimg: true, timestamp: Date.now() });
    const qrImg = String(createRes?.body?.data?.qrimg || createRes?.body?.data?.qrurl || '');
    return { key, qrImg };
  }
  if (subpath === '/qr/check' && method === 'GET') {
    const key = query.get('key') || '';
    const res = await callNetease('login_qr_check', { key, timestamp: Date.now() });
    const code = Number(res?.body?.code);
    if (code === 800) return { status: 'expired', message: '二维码已过期' };
    if (code === 801) return { status: 'waiting', message: '等待扫码…' };
    if (code === 802) return { status: 'scanned', message: '已扫码，请在手机上确认' };
    if (code === 803) {
      const ck = (Array.isArray(res?.cookie) && res.cookie.length) ? res.cookie : (res?.body?.cookie || '');
      if (ck) saveNeteaseCookie(ck, '');
      clearProviderStatusCache('netease');
      return { status: 'confirmed', message: '登录成功' };
    }
    return { status: 'waiting', message: res?.body?.message || '等待扫码…' };
  }
  if (subpath === '/logout' && method === 'POST') {
    if (neteaseSession.cookie) {
      await callNetease('logout', { timestamp: Date.now() }).catch(() => null);
    }
    neteaseSession = { cookie: '', uid: '' };
    writeJsonFile(NETEASE_SESSION_FILE, neteaseSession);
    clearProviderStatusCache('netease');
    return { ok: true };
  }
  if (subpath === '/search' && method === 'GET') {
    const q = (query.get('q') || '').trim();
    if (!q) return { tracks: [], page: 1, limit: 30, hasMore: false };
    const limit = Math.min(50, Math.max(1, Number(query.get('limit')) || 30));
    const page = Math.max(1, Math.floor(Number(query.get('page')) || 1));
    const res = await callNetease('cloudsearch', { keywords: q, type: 1, limit, offset: (page - 1) * limit });
    const list = res?.body?.result?.songs;
    const tracks = Array.isArray(list) ? list.map(normalizeNeteaseTrack).filter(Boolean) : [];
    return { tracks, page, limit, hasMore: tracks.length >= Math.min(limit, 10) };
  }
  if (subpath === '/playlists' && method === 'GET') {
    let uid = neteaseSession.uid;
    if (!uid && neteaseSession.cookie) {
      const st = await callNetease('login_status', { timestamp: Date.now() }).catch(() => null);
      uid = String(st?.body?.data?.profile?.userId || st?.body?.data?.account?.id || '');
      if (uid) saveNeteaseCookie('', uid);
    }
    if (!uid) throw new Error('请先登录网易云音乐');
    const res = await callNetease('user_playlist', { uid, limit: 100, offset: 0 });
    const list = Array.isArray(res?.body?.playlist) ? res.body.playlist : [];
    const playlists = list.filter((p) => p && p.id).map((p) => ({
      id: String(p.id),
      name: String(p.name || '未命名歌单'),
      coverUrl: String(p.coverImgUrl || '').replace(/^http:\/\//, 'https://'),
      trackCount: Number(p.trackCount || 0),
      meta: {},
    }));
    return { playlists };
  }
  if (subpath === '/playlist/tracks' && method === 'GET') {
    const id = query.get('id') || '';
    const res = await callNetease('playlist_track_all', { id, limit: 200, offset: 0 });
    const list = Array.isArray(res?.body?.songs) ? res.body.songs : [];
    return { tracks: list.map(normalizeNeteaseTrack).filter(Boolean) };
  }
  if (subpath === '/audio' && method === 'POST') {
    const remoteId = String(body.remoteId || '');
    for (const level of ['exhigh', 'standard']) {
      const res = await callNetease('song_url_v1', { id: remoteId, level }).catch(() => null);
      const item = Array.isArray(res?.body?.data) ? res.body.data[0] : null;
      if (item?.url) {
        return { url: String(item.url).replace(/^http:\/\//, 'https://'), preview: Boolean(item.freeTrialInfo) };
      }
    }
    const fallback = await callNetease('song_url', { id: remoteId, br: 320000 }).catch(() => null);
    const fbItem = Array.isArray(fallback?.body?.data) ? fallback.body.data[0] : null;
    if (fbItem?.url) {
      return { url: String(fbItem.url).replace(/^http:\/\//, 'https://'), preview: Boolean(fbItem.freeTrialInfo) };
    }
    throw new Error('未能获取网易云播放地址（可能需要登录或 VIP）');
  }
  if (subpath === '/lyrics' && method === 'GET') {
    const id = query.get('id') || '';
    if (!id) return { lyrics: '' };
    try {
      const res = await callNetease('lyric', { id });
      return {
        lyrics: String(res?.body?.lrc?.lyric || ''),
        tlyric: String(res?.body?.tlyric?.lyric || ''),
        rlyric: String(res?.body?.romalrc?.lyric || ''),
      };
    } catch {
      return { lyrics: '', tlyric: '', rlyric: '' };
    }
  }
  throw new Error('Unknown NetEase route');
}

const lxManager = createLxManager({ sessionsDir: SESSIONS_DIR, readJsonFile, writeJsonFile, makeTrackId });

// ============================================================================
// HTTP Server
// ============================================================================
function formatBridgeError(err) {
  if (err instanceof Error) return err.message || String(err);
  if (err && typeof err === 'object') {
    const body = err.body && typeof err.body === 'object' ? err.body : null;
    const msg = body?.error_msg || body?.msg || body?.message || err.message || err.msg;
    const code = body?.error_code ?? body?.errcode ?? body?.code ?? err.code;
    if (msg && code !== undefined && code !== null && code !== 0) return `${String(msg)} (code ${code})`;
    if (msg) return String(msg);
    if (code !== undefined && code !== null && code !== 0) return `上游接口返回错误 (code ${code})`;
    try {
      return JSON.stringify(err);
    } catch {}
  }
  return String(err);
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        done = true;
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => {
      if (done) return;
      done = true;
      resolve({});
    });
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1');
  const p = u.pathname;
  const method = req.method || 'GET';

  if (p === '/health') {
    return sendJson(res, 200, {
      ok: true,
      providers: ['kugou', 'qq', 'bodian', 'netease', 'lxmusic'],
      available: { kugou: kugouAvailable, qq: qqAvailable, bodian: bodianAvailable, netease: neteaseAvailable, lxmusic: true },
      moduleRoots: MODULE_ROOTS,
    });
  }

  const m = /^\/online\/(kugou|qq|bodian|netease|lxmusic)(\/.*)$/.exec(p);
  if (!m) return sendJson(res, 404, { error: 'Not Found' });
  const [, provider, subpath] = m;
  let body = {};
  if (method === 'POST') {
    try {
      body = await readBody(req);
    } catch (err) {
      return sendJson(res, err?.statusCode || 400, { error: err?.message || 'Invalid body' });
    }
  }
  try {
    let result;
    if (provider === 'bodian') result = await handleBodian(subpath, method, u.searchParams, body);
    else if (provider === 'kugou') result = await handleKugou(subpath, method, u.searchParams, body);
    else if (provider === 'netease') result = await handleNetease(subpath, method, u.searchParams, body);
    else if (provider === 'lxmusic') result = await lxManager.handleLx(subpath, method, u.searchParams, body);
    else result = await handleQq(subpath, method, u.searchParams, body);
    return sendJson(res, 200, result);
  } catch (err) {
    return sendJson(res, 502, { error: formatBridgeError(err) });
  }
});

if (require.main === module) {
  server.listen(ARGS.port, '127.0.0.1', () => {
    const addr = server.address();
    const actual = addr && typeof addr === 'object' ? addr.port : ARGS.port;
    console.log(`[yoyo-music-bridge] listening on http://127.0.0.1:${actual}`);
  });
}

module.exports = {
  extractQqSessionToken,
  parseQqLoginStatus,
  parseQqVipStatus,
  parseQqQrCheckResponse,
  buildQqQualityChain,
  normalizeQqTrack,
  normalizeNeteaseTrack,
  normalizeKugouTrack,
  cleanNeteaseCookie,
  formatBodianLyrics,
  ensureKugouDeviceCookies,
  kugouCookieObject,
  formatBridgeError,
  normalizeBodianQrStatus,
  resolveProviderStatusWithCache,
  clearProviderStatusCache,
};
