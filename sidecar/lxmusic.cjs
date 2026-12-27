'use strict';

// Sandboxed LX Music (洛雪自定义源) runtime & 4-platform public catalog search.
// Zero external npm dependencies: uses Node built-ins only.
const vm = require('vm');
const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const { URL } = require('url');

const MAX_SCRIPT_BYTES = 2 * 1024 * 1024;
const MAX_SCRIPTS = 64;
const MAX_RESP_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const LX_SOURCES_README_URLS = [
  'https://cdn.jsdelivr.net/gh/pdone/lx-music-source@main/README.md',
  'https://raw.githubusercontent.com/pdone/lx-music-source/main/README.md',
];
const LX_MS_PAGE_URL = 'https://lx-ms.pages.dev/';
const SUPPORTED_PLATFORMS = ['wy', 'tx', 'kg', 'kw'];
const LX_QUALITIES = ['128k', '320k', 'flac', 'flac24bit'];
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ============================================================================
// SSRF Egress Guard
// ============================================================================
function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark / fake-ip literal
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) return isPrivateIpv4(ip.slice(7));
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // link-local
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('无效的 URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`不允许的协议: ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost')) {
    throw new Error('不允许访问本机或局域网地址');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('不允许访问私有或回环 IP');
    return u;
  }
  if (!host.includes('.')) {
    throw new Error('不允许访问单标签内网主机名');
  }
  const records = await dns.promises.lookup(host, { all: true });
  if (!records.length) throw new Error('域名解析失败');
  for (const r of records) {
    // Allow 198.18.0.0/15 only when resolved via DNS (proxy fake-ip TUN mode)
    const isFakeIp = net.isIP(r.address) === 4 && /^198\.(18|19)\./.test(r.address);
    if (!isFakeIp && isPrivateIp(r.address)) {
      throw new Error('目标域名解析到私有或回环地址，已拦截');
    }
  }
  return u;
}

function safeFetchRaw(targetUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 15000, redirects = 0 } = {}) {
  return new Promise(async (resolve, reject) => {
    let u;
    try {
      u = await assertSafePublicUrl(targetUrl);
    } catch (err) {
      return reject(err);
    }
    const lib = u.protocol === 'https:' ? https : http;
    const reqHeaders = { ...headers };
    if (body !== null && body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(body));
    }
    const req = lib.request(u, { method, headers: reqHeaders, timeout: timeoutMs }, (res) => {
      const code = res.statusCode || 0;
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(code) && loc) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) return reject(new Error('重定向次数过多'));
        let nextUrl;
        try {
          nextUrl = new URL(loc, u).toString();
        } catch {
          return reject(new Error('无效的重定向地址'));
        }
        const nextHeaders = { ...headers };
        try {
          if (new URL(nextUrl).origin !== u.origin) {
            delete nextHeaders.cookie;
            delete nextHeaders.Cookie;
            delete nextHeaders.authorization;
            delete nextHeaders.Authorization;
          }
        } catch {}
        const nextMethod = code === 303 ? 'GET' : method;
        const nextBody = nextMethod === 'GET' ? null : body;
        return resolve(safeFetchRaw(nextUrl, { method: nextMethod, headers: nextHeaders, body: nextBody, timeoutMs, redirects: redirects + 1 }));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_RESP_BYTES) {
          req.destroy(new Error('响应体超过大小限制'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const flatHeaders = {};
        for (const [k, v] of Object.entries(res.headers || {})) {
          if (Array.isArray(v)) flatHeaders[k.toLowerCase()] = v.join(', ');
          else if (v !== undefined) flatHeaders[k.toLowerCase()] = String(v);
        }
        resolve({
          statusCode: code,
          statusMessage: res.statusMessage || '',
          headers: flatHeaders,
          raw: Buffer.concat(chunks),
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

// ============================================================================
// Script Header Parsing & Metadata Normalization
// ============================================================================
function parseScriptHeader(code, fileName = '') {
  const info = {
    name: fileName ? path.basename(fileName, path.extname(fileName)) : '未命名自定义源',
    description: '',
    version: '',
    author: '',
    homepage: '',
  };
  const block = /\/\*[\s\S]*?\*\//.exec(code.slice(0, 8192));
  if (block) {
    const text = block[0];
    for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
      const m = new RegExp(`@${key}\\s+(.+)`).exec(text);
      if (m && m[1]) info[key] = m[1].trim().slice(0, 200);
    }
  }
  return info;
}

function sanitizeSources(rawSources) {
  const out = {};
  if (!rawSources || typeof rawSources !== 'object') return out;
  for (const [k, v] of Object.entries(rawSources)) {
    const key = String(k).toLowerCase();
    if (!SUPPORTED_PLATFORMS.includes(key)) continue;
    const rawQ = Array.isArray(v?.qualitys) ? v.qualitys : (Array.isArray(v?.quality) ? v.quality : []);
    const qualitys = rawQ
      .map((q) => String(q).toLowerCase())
      .filter((q) => LX_QUALITIES.includes(q));
    out[key] = {
      name: String(v?.name || key),
      type: String(v?.type || 'music'),
      actions: Array.isArray(v?.actions) ? v.actions.map(String) : ['musicUrl'],
      qualitys: qualitys.length ? [...new Set(qualitys)] : ['128k'],
    };
  }
  return out;
}

// ============================================================================
// VM Sandbox for LX Scripts
// ============================================================================
function createLxUtils() {
  const toBuf = (input, enc) => {
    if (Buffer.isBuffer(input)) return Buffer.from(input);
    if (input instanceof Uint8Array) return Buffer.from(input);
    if (input instanceof ArrayBuffer) return Buffer.from(input);
    if (Array.isArray(input)) return Buffer.from(input);
    return Buffer.from(String(input ?? ''), enc || 'utf8');
  };
  return {
    buffer: {
      from: (input, enc) => toBuf(input, enc),
      bufToString: (buf, fmt) => toBuf(buf).toString(fmt || 'utf8'),
      concat: (list) => Buffer.concat((Array.isArray(list) ? list : []).map((b) => toBuf(b))),
    },
    crypto: {
      md5: (str) => crypto.createHash('md5').update(String(str ?? '')).digest('hex'),
      randomBytes: (size) => crypto.randomBytes(Math.min(1024, Math.max(0, Number(size) || 0))),
      aesEncrypt: (buffer, mode, key, iv) => {
        const alg = String(mode || 'aes-128-ecb').toLowerCase();
        const keyBuf = toBuf(key);
        const ivBuf = alg.includes('ecb') ? null : toBuf(iv || '');
        const cipher = crypto.createCipheriv(alg, keyBuf, ivBuf);
        return Buffer.concat([cipher.update(toBuf(buffer)), cipher.final()]);
      },
      rsaEncrypt: (buffer, key) => {
        const keyStr = Buffer.isBuffer(key) ? key.toString('utf8') : String(key);
        return crypto.publicEncrypt(
          { key: keyStr, padding: crypto.constants.RSA_NO_PADDING },
          toBuf(buffer),
        );
      },
    },
    zlib: {
      inflate: (buf) =>
        new Promise((resolve, reject) => {
          zlib.inflate(toBuf(buf), (err, out) => (err ? reject(err) : resolve(out)));
        }),
      deflate: (buf) =>
        new Promise((resolve, reject) => {
          zlib.deflate(toBuf(buf), (err, out) => (err ? reject(err) : resolve(out)));
        }),
    },
  };
}

function createSandboxRequest() {
  return (url, optionsOrCb, maybeCb) => {
    const opts = optionsOrCb && typeof optionsOrCb === 'object' ? optionsOrCb : {};
    const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
    let aborted = false;
    let settled = false;
    const finish = (...args) => {
      if (settled) return;
      settled = true;
      if (typeof cb === 'function') {
        try {
          cb(...args);
        } catch {}
      }
    };
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = {};
    if (opts.headers && typeof opts.headers === 'object') {
      for (const [k, v] of Object.entries(opts.headers)) {
        if (v !== undefined && v !== null) headers[k] = String(v);
      }
    }
    let body = null;
    if (opts.form && typeof opts.form === 'object') {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.form)) sp.set(k, String(v));
      body = Buffer.from(sp.toString(), 'utf8');
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
      }
    } else if (opts.body !== undefined && opts.body !== null) {
      if (typeof opts.body === 'string') body = Buffer.from(opts.body, 'utf8');
      else if (Buffer.isBuffer(opts.body) || opts.body instanceof Uint8Array) body = Buffer.from(opts.body);
      else {
        body = Buffer.from(JSON.stringify(opts.body), 'utf8');
        if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
          headers['content-type'] = 'application/json';
        }
      }
    }
    const timeoutMs = Number.isFinite(opts.timeout) && opts.timeout > 0 ? Math.min(30000, Number(opts.timeout)) : 15000;
    safeFetchRaw(String(url), { method, headers, body, timeoutMs })
      .then((res) => {
        if (aborted) return;
        const text = res.raw.toString('utf8');
        let parsed = text;
        try {
          parsed = JSON.parse(text);
        } catch {}
        finish(
          null,
          {
            statusCode: res.statusCode,
            statusMessage: res.statusMessage,
            headers: res.headers,
            bytes: res.raw.length,
            raw: res.raw,
            body: parsed,
          },
          parsed,
        );
      })
      .catch((err) => finish(err instanceof Error ? err : new Error(String(err))));

    return () => {
      aborted = true;
      finish(new Error('request aborted'));
    };
  };
}

async function loadScriptIntoSandbox(scriptRecord, timeoutMs = 8000) {
  const EVENT_NAMES = { inited: 'inited', request: 'request', updateAlert: 'updateAlert' };
  const handlers = new Map();
  let declared = null;
  let inited = false;
  let failure = null;
  let wake = () => {};
  const ready = new Promise((resolve) => {
    wake = resolve;
  });

  const lx = {
    version: '2.0.0',
    env: 'desktop',
    currentScriptInfo: {
      name: scriptRecord.name,
      description: scriptRecord.description || '',
      version: scriptRecord.version || '',
      author: scriptRecord.author || '',
      homepage: scriptRecord.homepage || '',
      rawScript: scriptRecord.code,
    },
    EVENT_NAMES,
    request: createSandboxRequest(),
    on(event, handler) {
      if (typeof handler === 'function') {
        const key = String(event);
        const list = handlers.get(key) || [];
        list.push(handler);
        handlers.set(key, list);
      }
      return Promise.resolve();
    },
    send(event, data) {
      if (event === EVENT_NAMES.inited) {
        declared = data?.sources ?? null;
        inited = true;
        wake();
      }
      return Promise.resolve();
    },
    utils: createLxUtils(),
  };

  const activeTimers = new Set();
  const safeSetTimeout = (fn, delay, ...args) => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      try {
        if (typeof fn === 'function') fn(...args);
      } catch {}
    }, delay);
    activeTimers.add(id);
    return id;
  };
  const safeClearTimeout = (id) => {
    activeTimers.delete(id);
    clearTimeout(id);
  };
  const dispose = () => {
    for (const id of activeTimers) clearTimeout(id);
    activeTimers.clear();
  };

  const sandbox = {
    lx,
    Buffer,
    console: {
      log: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    setTimeout: safeSetTimeout,
    clearTimeout: safeClearTimeout,
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox, {
    codeGeneration: { strings: true, wasm: false },
  });

  try {
    const fn = vm.runInContext(`(function(){"use strict";\n${scriptRecord.code}\n})`, ctx, {
      filename: `${scriptRecord.name || 'lx-script'}.js`,
      timeout: 5000,
    });
    const returned = fn();
    if (returned && typeof returned.then === 'function') {
      returned.then(undefined, (err) => {
        failure = err instanceof Error ? err.message : String(err);
        wake();
      });
    }
  } catch (err) {
    dispose();
    throw new Error(`脚本执行出错: ${err instanceof Error ? err.message : String(err)}`);
  }

  let timer;
  await Promise.race([
    ready,
    new Promise((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);

  if (!inited) {
    dispose();
    throw new Error(failure ? `脚本初始化失败: ${failure}` : '脚本未调用 lx.send("inited")');
  }
  const reqHandlers = handlers.get(EVENT_NAMES.request) || [];
  if (!reqHandlers.length) {
    dispose();
    throw new Error('脚本未注册 lx.on("request") 回调');
  }
  const sources = sanitizeSources(declared);
  if (!Object.keys(sources).length) {
    dispose();
    throw new Error('脚本未声明支持的音源平台（wy/tx/kg/kw）');
  }

  return {
    sources,
    dispose,
    async call(payload, callTimeoutMs = 15000) {
      let lastErr = new Error('脚本未返回播放地址');
      for (const handler of reqHandlers) {
        try {
          const result = await new Promise((resolve, reject) => {
            let settled = false;
            const t = setTimeout(() => {
              if (!settled) {
                settled = true;
                reject(new Error('脚本响应超时'));
              }
            }, callTimeoutMs);
            const done = (err, val) => {
              if (settled) return;
              settled = true;
              clearTimeout(t);
              if (err) reject(err instanceof Error ? err : new Error(String(err)));
              else resolve(val);
            };
            let ret;
            try {
              ret = handler(payload, done);
            } catch (err) {
              return done(err);
            }
            if (ret && typeof ret.then === 'function') {
              ret.then(
                (v) => {
                  if (v !== undefined && v !== null) done(null, v);
                },
                (e) => done(e),
              );
            } else if (ret !== undefined) {
              done(null, ret);
            }
          });
          if (result !== undefined && result !== null) return result;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    },
  };
}

// ============================================================================
// 4-Platform Public Catalog Search
// ============================================================================
function stripTags(v) {
  return String(v ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCover(raw, size = 400) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const sized = s
    .replace('{size}', String(size))
    .replace(/^https?:\/\/(img\d+\.)?kwcdn\.kuwo\.cn/i, 'https://img1.kuwo.cn');
  if (sized.startsWith('//')) return `https:${sized}`;
  if (/^http:\/\//i.test(sized)) return `https://${sized.slice(7)}`;
  return /^https:\/\//i.test(sized) ? sized : '';
}

function normalizeKuwoCover(raw) {
  const s = String(raw || '').trim().replace(/^\/+/, '');
  if (!s) return '';
  if (/^star\//i.test(s)) return `https://img1.kuwo.cn/${s}`;
  if (/^\d+\/[\w.-]+\/[\w.-]+\/[\w.-]+\.(?:jpe?g|png|webp)$/i.test(s)) {
    return `https://img1.kuwo.cn/star/albumcover/${s}`;
  }
  return normalizeCover(s);
}

function parseLooseJson(text) {
  const trimmed = String(text || '').trim().replace(/^\uFEFF/, '');
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {}
  try {
    return JSON.parse(trimmed.replace(/'/g, '"'));
  } catch {
    return null;
  }
}

async function catalogFetchJson(url, referer = '') {
  const headers = { 'User-Agent': BROWSER_UA };
  if (referer) headers.Referer = referer;
  const res = await safeFetchRaw(url, { method: 'GET', headers, timeoutMs: 10000 });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`曲库请求失败 (HTTP ${res.statusCode})`);
  }
  const parsed = parseLooseJson(res.raw.toString('utf8'));
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('曲库返回非 JSON 内容');
  }
  return parsed;
}

function makeLxTrack(platform, nativeId, { title, artist, album, duration, coverUrl, songId = '', albumId = '', albumMid = '', mediaMid = '', audioId = '' }, makeTrackId) {
  const cleanId = String(nativeId || '').trim();
  if (!cleanId || !title) return null;
  return {
    id: makeTrackId('lxmusic', `${platform}:${cleanId}`),
    source: 'lxmusic',
    title: stripTags(title),
    artist: stripTags(artist),
    album: stripTags(album),
    duration: Math.max(0, Number(duration) || 0),
    cover_url: coverUrl || '',
    has_lyrics: true,
    meta: {
      platform,
      nativeId: cleanId,
      songId: String(songId || ''),
      albumId: String(albumId || ''),
      albumMid: String(albumMid || ''),
      mediaMid: String(mediaMid || ''),
      audioId: String(audioId || ''),
      title: stripTags(title),
      artist: stripTags(artist),
      album: stripTags(album),
      duration: Math.max(0, Number(duration) || 0),
      coverUrl: coverUrl || '',
    },
  };
}

async function searchLxSongs(platform, query, limit, makeTrackId) {
  const q = String(query || '').trim();
  if (!q) return [];
  const lim = Math.min(50, Math.max(1, Number(limit) || 30));
  const enc = encodeURIComponent(q);

  if (platform === 'wy') {
    const json = await catalogFetchJson(
      `https://music.163.com/api/cloudsearch/pc?s=${enc}&type=1&limit=${lim}&offset=0`,
      'https://music.163.com/',
    );
    const list = json?.result?.songs;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) =>
        makeLxTrack(
          'wy',
          s.id,
          {
            title: s.name,
            artist: (s.ar || s.artists || []).map((a) => a.name).filter(Boolean).join(' / '),
            album: s.al?.name || s.album?.name || '',
            duration: Number(s.dt || s.duration || 0) / 1000,
            coverUrl: normalizeCover(s.al?.picUrl || s.album?.picUrl),
            albumId: s.al?.id || s.album?.id || '',
          },
          makeTrackId,
        ),
      )
      .filter(Boolean);
  }

  if (platform === 'kg') {
    const json = await catalogFetchJson(
      `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${enc}&page=1&pagesize=${lim}&showtype=1`,
    );
    const list = json?.data?.info;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const hash = String(s.hash || s.sqhash || s.hqhash || '').toLowerCase();
        const fn = stripTags(s.filename || '');
        const splitIdx = fn.indexOf(' - ');
        const fallbackArtist = splitIdx > 0 ? fn.slice(0, splitIdx) : '';
        const fallbackTitle = splitIdx > 0 ? fn.slice(splitIdx + 3) : fn;
        return makeLxTrack(
          'kg',
          hash,
          {
            title: s.songname_original || s.songname || fallbackTitle,
            artist: s.singername || fallbackArtist,
            album: s.album_name || '',
            duration: Number(s.duration || 0),
            coverUrl: normalizeCover(s.img || s.album_img || s.trans_param?.union_cover),
            albumId: s.album_id || '',
            audioId: s.album_audio_id || '',
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  if (platform === 'tx') {
    const json = await catalogFetchJson(
      `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&p=1&n=${lim}&w=${enc}`,
      'https://y.qq.com/',
    );
    const list = json?.data?.song?.list;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const mid = String(s.songmid || s.mid || '');
        const albummid = String(s.albummid || s.album?.mid || '');
        return makeLxTrack(
          'tx',
          mid || s.songid,
          {
            title: s.songname || s.title || '',
            artist: (s.singer || []).map((a) => a.name).filter(Boolean).join(' / '),
            album: s.albumname || s.album?.name || '',
            duration: Number(s.interval || 0),
            coverUrl: albummid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albummid}.jpg` : '',
            songId: s.songid || '',
            albumId: s.albumid || '',
            albumMid: albummid,
            mediaMid: s.strMediaMid || s.media_mid || mid,
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  if (platform === 'kw') {
    const json = await catalogFetchJson(
      `https://search.kuwo.cn/r.s?all=${enc}&ft=music&itemset=web_2013&client=kt&pn=0&rn=${lim}&rformat=json&encoding=utf8`,
    );
    const list = json?.abslist;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const rid = String(s.MUSICRID || '').replace(/^MUSIC_/i, '');
        return makeLxTrack(
          'kw',
          rid,
          {
            title: s.SONGNAME || s.NAME || '',
            artist: s.ARTIST || '',
            album: s.ALBUM || '',
            duration: Number(s.DURATION || 0),
            coverUrl: normalizeKuwoCover(s.web_albumpic_short || s.hts_MVPIC || s.ALBUMPIC || ''),
            albumId: s.ALBUMID || '',
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  throw new Error(`不支持的搜索平台: ${platform}`);
}

function buildMusicInfo(meta) {
  const platform = String(meta.platform || '');
  const nativeId = String(meta.nativeId || '');
  const dur = Math.max(0, Math.round(Number(meta.duration) || 0));
  const mm = String(Math.floor(dur / 60)).padStart(2, '0');
  const ss = String(dur % 60).padStart(2, '0');
  const singer = String(meta.artist || '');
  return {
    name: String(meta.title || ''),
    title: String(meta.title || ''),
    singer,
    artist: singer,
    source: platform,
    platform,
    songmid: nativeId,
    songId: platform === 'tx' && meta.songId ? String(meta.songId) : nativeId,
    songid: nativeId,
    musicId: nativeId,
    musicid: nativeId,
    id: nativeId,
    mid: nativeId,
    rid: nativeId,
    copyrightId: nativeId,
    interval: `${mm}:${ss}`,
    duration: dur,
    albumName: String(meta.album || ''),
    album: String(meta.album || ''),
    albumId: String(meta.albumId || ''),
    img: String(meta.coverUrl || ''),
    ...(platform === 'kg' ? { hash: nativeId, ...(meta.audioId ? { audioId: String(meta.audioId) } : {}) } : {}),
    ...(platform === 'tx' ? { strMediaMid: String(meta.mediaMid || ''), albumMid: String(meta.albumMid || '') } : {}),
  };
}

function pickQuality(supported, preferred = '320k') {
  if (!Array.isArray(supported) || !supported.length) return '128k';
  const idx = LX_QUALITIES.indexOf(preferred);
  for (let i = idx >= 0 ? idx : 1; i >= 0; i--) {
    if (supported.includes(LX_QUALITIES[i])) return LX_QUALITIES[i];
  }
  for (let i = (idx >= 0 ? idx : 1) + 1; i < LX_QUALITIES.length; i++) {
    if (supported.includes(LX_QUALITIES[i])) return LX_QUALITIES[i];
  }
  return supported[0];
}

const VERSION_WORDS = [
  'live', 'remix', 'dj', '伴奏', '纯音乐', '翻唱', 'cover',
  '现场', 'acoustic', 'instrumental', 'demo', '合唱', '钢琴', '吉他',
];

function normalizeMatchText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s'.,，&"、()（）`~<>|/\[\]!！\-_·•]+/g, '');
}

function hasMatchingVersionWords(candTitle, targetTitle) {
  const c = String(candTitle || '').toLowerCase();
  const t = String(targetTitle || '').toLowerCase();
  for (const word of VERSION_WORDS) {
    if (c.includes(word) !== t.includes(word)) return false;
  }
  return true;
}

function splitArtistTokens(artist) {
  return String(artist || '')
    .split(/[、&;；/,，|]+/)
    .map(normalizeMatchText)
    .filter(Boolean);
}

function artistsOverlap(candArtist, targetArtist) {
  const tNorm = normalizeMatchText(targetArtist);
  if (!tNorm) return true;
  const cNorm = normalizeMatchText(candArtist);
  if (!cNorm) return false;
  if (cNorm.includes(tNorm) || tNorm.includes(cNorm)) return true;
  const tTokens = splitArtistTokens(targetArtist);
  const cTokens = splitArtistTokens(candArtist);
  return tTokens.some((tok) => cTokens.some((ct) => ct === tok || ct.includes(tok) || tok.includes(ct)));
}

function matchFallbackCandidate(candidates, target) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const targetTitle = String(target?.title || '').trim();
  const fTargetTitle = normalizeMatchText(targetTitle);
  if (!fTargetTitle) return null;
  const targetArtist = String(target?.artist || '').trim();
  const fTargetArtist = normalizeMatchText(targetArtist);
  const targetDur = Number(target?.duration) || 0;

  let best = null;
  let bestScore = 0;

  for (const cand of candidates) {
    const candTitle = String(cand?.title || '').trim();
    const fCandTitle = normalizeMatchText(candTitle);
    if (!fCandTitle) continue;
    if (!hasMatchingVersionWords(candTitle, targetTitle)) continue;

    const candDur = Number(cand?.duration) || 0;
    if (targetDur > 0 && candDur > 0 && Math.abs(candDur - targetDur) > 5) continue;

    const candArtist = String(cand?.artist || '').trim();
    const fCandArtist = normalizeMatchText(candArtist);
    const titleExact = fCandTitle === fTargetTitle;
    const titleContains = !titleExact && (fCandTitle.includes(fTargetTitle) || fTargetTitle.includes(fCandTitle));
    const artistOk = artistsOverlap(candArtist, targetArtist);

    let score = 0;
    if (titleExact && artistOk) {
      score = 100;
      if (targetDur > 0 && candDur > 0) score += Math.max(0, 5 - Math.abs(candDur - targetDur));
    } else if (titleContains && fTargetArtist && fCandArtist === fTargetArtist) {
      score = 70;
    } else if (titleExact && !fTargetArtist) {
      score = 60;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

async function validateAudioUrl(rawRes) {
  const url = typeof rawRes === 'string'
    ? rawRes.trim()
    : (typeof rawRes?.url === 'string' ? rawRes.url.trim() : '');
  if (!url) throw new Error('脚本未返回有效的播放地址');
  if (url.length > 2048 || !/^https?:\/\//i.test(url)) {
    throw new Error('脚本返回的播放地址格式无效');
  }
  await assertSafePublicUrl(url);
  return url;
}

// ============================================================================
// Remote Script Fetching, Discovery & Health Probing
// ============================================================================
function isLikelyHtml(text, contentType = '') {
  if (/text\/html/i.test(contentType)) return true;
  const head = text.trimStart().slice(0, 128).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<?xml');
}

function fileNameFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[parts.length - 1] === 'latest.js') {
      return `${parts[parts.length - 2]}.js`;
    }
    return parts[parts.length - 1] || 'remote-source.js';
  } catch {
    return 'remote-source.js';
  }
}

async function fetchScriptFromUrl(rawUrl, timeoutMs = 15000) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('请输入有效的 http/https 脚本链接');
  const res = await safeFetchRaw(url, {
    method: 'GET',
    headers: { 'User-Agent': BROWSER_UA, Accept: '*/*' },
    timeoutMs,
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`下载失败 (HTTP ${res.statusCode})`);
  }
  if (res.raw.length > MAX_SCRIPT_BYTES) {
    throw new Error('脚本超过 2 MB 上限');
  }
  const code = res.raw.toString('utf8');
  if (!code.trim()) throw new Error('脚本内容为空');
  if (isLikelyHtml(code, res.headers['content-type'] || '')) {
    throw new Error('返回的是网页内容而非 JS 脚本');
  }
  return { code, fileName: fileNameFromUrl(url), url };
}

function buildSourceEntry(name, slug, preferredUrl, extraMirrors = []) {
  const lxMsUrl = `https://lx-ms.pages.dev/src/${slug}/latest.js`;
  const ghRawUrl = `https://raw.githubusercontent.com/pdone/lx-music-source/main/${slug}/latest.js`;
  const proxyUrl = `https://gh-proxy.org/raw.githubusercontent.com/pdone/lx-music-source/main/${slug}/latest.js`;
  const mirrors = [...new Set([preferredUrl, lxMsUrl, proxyUrl, ghRawUrl, ...extraMirrors].filter(Boolean))];
  return { name: name || slug, slug, url: mirrors[0], mirrors };
}

function parsePdoneReadme(md) {
  const items = [];
  const seen = new Set();
  const sections = String(md || '').split(/\r?\n(?=###\s+)/);
  for (const sec of sections) {
    const titleMatch = /^###\s+([^\r\n]+)/.exec(sec);
    if (!titleMatch) continue;
    const name = titleMatch[1].trim();
    const urlMatches = [...sec.matchAll(/https?:\/\/[^\s"'`<>]+\/pdone\/lx-music-source\/main\/([^/\s"'`<>]+)\/latest\.js/gi)];
    if (!urlMatches.length) continue;
    const slug = urlMatches[0][1];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const urls = urlMatches.map((m) => m[0]);
    items.push(buildSourceEntry(name, slug, `https://lx-ms.pages.dev/src/${slug}/latest.js`, urls));
  }
  return items;
}

function parseLxMsHtml(html) {
  const items = [];
  const seen = new Set();
  const matches = [...String(html || '').matchAll(/https?:\/\/(?:lx-ms\.pages\.dev\/src|raw\.githubusercontent\.com\/pdone\/lx-music-source\/main)\/([^/\s"'`<>]+)\/latest\.js/gi)];
  for (const m of matches) {
    const slug = m[1];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    items.push(buildSourceEntry(slug === 'allinone' ? '仓库音源整合' : slug, slug, `https://lx-ms.pages.dev/src/${slug}/latest.js`));
  }
  return items;
}

async function discoverLxSources() {
  let items = [];
  let fetchedFrom = '';
  const errors = [];

  for (const readmeUrl of LX_SOURCES_README_URLS) {
    try {
      const res = await safeFetchRaw(readmeUrl, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*' },
        timeoutMs: 12000,
      });
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const parsed = parsePdoneReadme(res.raw.toString('utf8'));
        if (parsed.length) {
          items = parsed;
          fetchedFrom = readmeUrl;
          break;
        }
      }
      errors.push(`${readmeUrl}: HTTP ${res.statusCode}`);
    } catch (err) {
      errors.push(`${readmeUrl}: ${err.message}`);
    }
  }

  if (!items.length) {
    try {
      const res = await safeFetchRaw(LX_MS_PAGE_URL, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,*/*' },
        timeoutMs: 12000,
      });
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const parsed = parseLxMsHtml(res.raw.toString('utf8'));
        if (parsed.length) {
          items = parsed;
          fetchedFrom = LX_MS_PAGE_URL;
        }
      } else {
        errors.push(`${LX_MS_PAGE_URL}: HTTP ${res.statusCode}`);
      }
    } catch (err) {
      errors.push(`${LX_MS_PAGE_URL}: ${err.message}`);
    }
  }

  if (!items.length) {
    throw new Error(`获取音源列表失败：${errors.join('；') || '未解析到有效链接'}`);
  }

  // Ensure the official all-in-one bundle is always listed first.
  const allIdx = items.findIndex((x) => x.slug === 'allinone');
  if (allIdx > 0) {
    const [allItem] = items.splice(allIdx, 1);
    items.unshift(allItem);
  } else if (allIdx === -1) {
    items.unshift(buildSourceEntry('仓库音源整合 (allinone)', 'allinone', 'https://lx-ms.pages.dev/src/allinone/latest.js'));
  }

  return { sources: items, fetchedFrom };
}

function withTimeout(promise, ms, msg = '操作超时') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(msg)), ms);
    Promise.resolve(promise).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

async function checkAudioReachable(audioUrl, timeoutMs = 6000) {
  await assertSafePublicUrl(audioUrl);
  try {
    const res = await safeFetchRaw(audioUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': BROWSER_UA },
      timeoutMs,
    });
    if (res.statusCode >= 200 && res.statusCode < 400) return res.statusCode;
  } catch {}
  const res = await safeFetchRaw(audioUrl, {
    method: 'GET',
    headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-1' },
    timeoutMs,
  });
  return res.statusCode;
}

// ============================================================================
// Manager Factory
// ============================================================================
function createLxManager({ sessionsDir, readJsonFile, writeJsonFile, makeTrackId }) {
  const storeFile = path.join(sessionsDir, 'lx-scripts.json');
  let store = readJsonFile(storeFile, { activeId: '', scripts: [] });
  if (!Array.isArray(store.scripts)) store.scripts = [];
  let runtime = null;
  let runtimeScriptId = '';
  const probeTrackCache = new Map();

  function persist() {
    writeJsonFile(storeFile, store);
  }

  function publicScript(s) {
    return {
      id: s.id,
      name: s.name,
      description: s.description || '',
      version: s.version || '',
      author: s.author || '',
      sourceUrl: s.sourceUrl || '',
      sources: s.sources || {},
    };
  }

  function statusPayload() {
    const active = store.scripts.find((s) => s.id === store.activeId) || null;
    return {
      activeId: active ? active.id : '',
      activeScript: active ? publicScript(active) : null,
      scripts: store.scripts.map(publicScript),
    };
  }

  async function ensureRuntime() {
    const active = store.scripts.find((s) => s.id === store.activeId);
    if (!active) throw new Error('请先导入洛雪自定义源脚本');
    if (runtime && runtimeScriptId === active.id) return { runtime, script: active };
    const loaded = await loadScriptIntoSandbox(active);
    runtime = loaded;
    runtimeScriptId = active.id;
    return { runtime, script: active };
  }

  async function upsertScript(code, fileName, sourceUrl = '') {
    if (!code.trim()) throw new Error('脚本内容为空');
    if (Buffer.byteLength(code, 'utf8') > MAX_SCRIPT_BYTES) throw new Error('脚本超过 2 MB 上限');
    const header = parseScriptHeader(code, fileName || '');
    const existingIdx = sourceUrl
      ? store.scripts.findIndex((s) => s.sourceUrl === sourceUrl)
      : -1;
    if (existingIdx === -1 && store.scripts.length >= MAX_SCRIPTS) {
      throw new Error(`最多保存 ${MAX_SCRIPTS} 个脚本`);
    }
    const id = existingIdx >= 0 ? store.scripts[existingIdx].id : ('lx_' + crypto.randomBytes(6).toString('hex'));
    const tempRecord = {
      id,
      ...header,
      sourceUrl,
      code,
      sources: {},
    };
    const loaded = await loadScriptIntoSandbox(tempRecord);
    tempRecord.sources = loaded.sources;
    if (existingIdx >= 0) {
      store.scripts[existingIdx] = tempRecord;
    } else {
      store.scripts.push(tempRecord);
    }
    store.activeId = tempRecord.id;
    runtime?.dispose?.();
    runtime = loaded;
    runtimeScriptId = tempRecord.id;
    persist();
    return statusPayload();
  }

  async function getProbeTrack(platform) {
    if (probeTrackCache.has(platform)) return probeTrackCache.get(platform);
    const tracks = await searchLxSongs(platform, '晴天', 3, makeTrackId);
    const track = tracks[0] || null;
    if (track) probeTrackCache.set(platform, track);
    return track;
  }

  async function probeScript({ code, fileName = '', url = '', mirrors = [] }) {
    const t0 = Date.now();
    let finalUrl = url;
    let finalCode = code || '';
    let finalFileName = fileName;

    if (!finalCode.trim()) {
      const candidates = [...new Set([url, ...(Array.isArray(mirrors) ? mirrors : [])].filter(Boolean))];
      if (!candidates.length) {
        return { status: 'error', error: '缺少脚本内容或链接', latencyMs: Date.now() - t0 };
      }
      let lastErr = null;
      for (const candidate of candidates) {
        try {
          const fetched = await fetchScriptFromUrl(candidate, 10000);
          finalCode = fetched.code;
          finalFileName = fetched.fileName;
          finalUrl = fetched.url;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) {
        return { status: 'error', url: finalUrl, error: lastErr.message, latencyMs: Date.now() - t0 };
      }
    }

    const header = parseScriptHeader(finalCode, finalFileName);
    let loaded;
    try {
      loaded = await withTimeout(
        loadScriptIntoSandbox({ id: 'probe', ...header, code: finalCode, sources: {} }),
        6000,
        '脚本初始化超时'
      );
    } catch (err) {
      return {
        status: 'error',
        name: header.name,
        version: header.version,
        url: finalUrl,
        error: `加载失败：${err.message}`,
        latencyMs: Date.now() - t0,
      };
    }

    const sourceKeys = Object.keys(loaded.sources || {});
    if (!sourceKeys.length) {
      loaded.dispose?.();
      return {
        status: 'error',
        name: header.name,
        version: header.version,
        url: finalUrl,
        error: '脚本未声明任何可用平台',
        latencyMs: Date.now() - t0,
      };
    }

    const plat = ['wy', 'tx', 'kg', 'kw'].find((p) => sourceKeys.includes(p)) || sourceKeys[0];
    try {
      let sampleTrack = null;
      try {
        sampleTrack = await getProbeTrack(plat);
      } catch {}
      if (!sampleTrack) {
        return {
          status: 'loaded',
          name: header.name,
          version: header.version,
          url: finalUrl,
          sources: sourceKeys,
          platform: plat,
          error: '脚本已加载，但测试曲目搜索失败',
          latencyMs: Date.now() - t0,
        };
      }

      const quality = pickQuality(loaded.sources[plat]?.qualitys, '128k');
      const musicInfo = buildMusicInfo({ ...(sampleTrack.meta || sampleTrack), platform: plat });
      const rawRes = await withTimeout(
        loaded.call({ source: plat, action: 'musicUrl', info: { type: quality, musicInfo } }),
        8000,
        '获取播放链接超时'
      );
      const audioUrl = typeof rawRes === 'string' ? rawRes : (typeof rawRes?.url === 'string' ? rawRes.url : '');
      if (!audioUrl) {
        return {
          status: 'loaded',
          name: header.name,
          version: header.version,
          url: finalUrl,
          sources: sourceKeys,
          platform: plat,
          error: '未返回有效播放地址',
          latencyMs: Date.now() - t0,
        };
      }
      const httpCode = await checkAudioReachable(audioUrl, 6000);
      if (httpCode >= 200 && httpCode < 400) {
        return {
          status: 'ok',
          name: header.name,
          version: header.version,
          url: finalUrl,
          sources: sourceKeys,
          platform: plat,
          quality,
          httpCode,
          latencyMs: Date.now() - t0,
        };
      }
      return {
        status: 'loaded',
        name: header.name,
        version: header.version,
        url: finalUrl,
        sources: sourceKeys,
        platform: plat,
        error: `音频地址返回 HTTP ${httpCode}`,
        latencyMs: Date.now() - t0,
      };
    } catch (err) {
      return {
        status: 'loaded',
        name: header.name,
        version: header.version,
        url: finalUrl,
        sources: sourceKeys,
        platform: plat,
        error: err.message,
        latencyMs: Date.now() - t0,
      };
    } finally {
      loaded.dispose?.();
    }
  }

  async function handleLx(subpath, method, query, body) {
    if (subpath === '/status' && method === 'GET') {
      return statusPayload();
    }
    if (subpath === '/scripts/import' && method === 'POST') {
      return upsertScript(String(body.code || ''), body.fileName || '', String(body.sourceUrl || ''));
    }
    if (subpath === '/scripts/import-url' && method === 'POST') {
      const candidates = [...new Set([String(body.url || '').trim(), ...(Array.isArray(body.mirrors) ? body.mirrors : [])].filter(Boolean))];
      if (!candidates.length) throw new Error('请输入脚本链接');
      const canonicalUrl = candidates[0];
      let lastErr = null;
      for (const candidate of candidates) {
        try {
          const fetched = await fetchScriptFromUrl(candidate, 15000);
          return await upsertScript(fetched.code, fetched.fileName, canonicalUrl);
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('下载脚本失败');
    }
    if (subpath === '/sources/discover' && method === 'GET') {
      return discoverLxSources();
    }
    if (subpath === '/scripts/check' && method === 'POST') {
      const id = String(body.id || '');
      if (id) {
        const found = store.scripts.find((s) => s.id === id);
        if (!found) throw new Error('脚本不存在');
        return probeScript({ code: found.code, fileName: found.name, url: found.sourceUrl || '' });
      }
      return probeScript({
        code: String(body.code || ''),
        fileName: String(body.fileName || ''),
        url: String(body.url || ''),
        mirrors: Array.isArray(body.mirrors) ? body.mirrors : [],
      });
    }
    if (subpath === '/scripts/select' && method === 'POST') {
      const id = String(body.id || '');
      const found = store.scripts.find((s) => s.id === id);
      if (!found) throw new Error('脚本不存在');
      const loaded = await loadScriptIntoSandbox(found);
      store.activeId = found.id;
      runtime?.dispose?.();
      runtime = loaded;
      runtimeScriptId = found.id;
      persist();
      return statusPayload();
    }
    if (subpath === '/scripts/remove' && method === 'POST') {
      const id = String(body.id || '');
      store.scripts = store.scripts.filter((s) => s.id !== id);
      if (store.activeId === id) {
        store.activeId = store.scripts[0]?.id || '';
        runtime?.dispose?.();
        runtime = null;
        runtimeScriptId = '';
      }
      persist();
      return statusPayload();
    }
    if (subpath === '/search' && method === 'GET') {
      const platform = String(query.get('platform') || 'wy').toLowerCase();
      const q = String(query.get('q') || '').trim();
      const limit = Number(query.get('limit')) || 30;
      const tracks = await searchLxSongs(platform, q, limit, makeTrackId);
      return { tracks };
    }
    async function resolveFallbackAudio(rt, script, params) {
      const title = String(params?.title || params?.name || '').trim();
      const artist = String(params?.artist || params?.singer || '').trim();
      const duration = Number(params?.duration) || 0;
      const excludePlatform = String(params?.excludePlatform || '').toLowerCase();
      const preferred = typeof params?.quality === 'string' && LX_QUALITIES.includes(params.quality)
        ? params.quality
        : '320k';
      if (!title) throw new Error('缺少曲目名称，无法跨源换源');

      const platforms = SUPPORTED_PLATFORMS.filter(
        (p) => p !== excludePlatform && script.sources?.[p],
      );
      if (!platforms.length) throw new Error('当前脚本没有可用于换源的其他平台');

      const searchQuery = artist ? `${title} ${artist}` : title;
      const searchResults = await Promise.all(
        platforms.map(async (plat) => {
          try {
            const list = await withTimeout(
              searchLxSongs(plat, searchQuery, 15, makeTrackId),
              6000,
              '搜索超时',
            );
            const matched = matchFallbackCandidate(list, { title, artist, duration });
            return matched ? { plat, matched } : null;
          } catch {
            return null;
          }
        }),
      );

      let lastErr = new Error('跨源换源未找到可播放曲目');
      for (const entry of searchResults) {
        if (!entry) continue;
        const { plat, matched } = entry;
        const sourceDecl = script.sources?.[plat];
        if (!sourceDecl) continue;
        const quality = pickQuality(sourceDecl.qualitys, preferred);
        const musicInfo = buildMusicInfo({ ...(matched.meta || matched), platform: plat });
        try {
          const rawRes = await rt.call(
            { source: plat, action: 'musicUrl', info: { type: quality, musicInfo } },
            10000,
          );
          const url = await validateAudioUrl(rawRes);
          return { url, quality, platform: plat, fallback: true };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    }

    if (subpath === '/audio' && method === 'POST') {
      const { runtime: rt, script } = await ensureRuntime();
      const platform = String(body.platform || '').toLowerCase();
      const sourceDecl = script.sources?.[platform];
      const preferred = typeof body.quality === 'string' && LX_QUALITIES.includes(body.quality) ? body.quality : '320k';

      let primaryErr = null;
      if (sourceDecl) {
        const quality = pickQuality(sourceDecl.qualitys, preferred);
        const musicInfo = buildMusicInfo(body);
        try {
          const rawRes = await rt.call(
            { source: platform, action: 'musicUrl', info: { type: quality, musicInfo } },
            10000,
          );
          const url = await validateAudioUrl(rawRes);
          return { url, quality };
        } catch (err) {
          primaryErr = err;
        }
      } else {
        primaryErr = new Error(`当前脚本「${script.name}」不支持平台: ${platform}`);
      }

      if (body.title || body.name) {
        try {
          return await resolveFallbackAudio(rt, script, {
            title: body.title || body.name,
            artist: body.artist || body.singer || '',
            duration: body.duration || 0,
            excludePlatform: platform,
            quality: preferred,
          });
        } catch {}
      }
      throw primaryErr;
    }
    if (subpath === '/fallback-audio' && method === 'POST') {
      const { runtime: rt, script } = await ensureRuntime();
      return resolveFallbackAudio(rt, script, body);
    }
    if (subpath === '/lyrics' && method === 'GET') {
      return { lyrics: '' };
    }
    throw new Error('Unknown LX Music route');
  }

  return { handleLx, assertSafePublicUrl };
}

module.exports = {
  createLxManager,
  assertSafePublicUrl,
  matchFallbackCandidate,
  validateAudioUrl,
};
