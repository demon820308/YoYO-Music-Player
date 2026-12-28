'use strict';

// Sandboxed LX Music (洛雪自定义源) runtime & 4-platform public catalog search.
// Zero external npm dependencies: uses Node built-ins only.
const vm = require('vm');
const { Worker } = require('worker_threads');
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
const SUPPORTED_PLATFORMS = ['wy', 'tx', 'kg', 'kw', 'mg'];
const LX_QUALITIES = ['128k', '192k', '320k', 'flac', 'flac24bit'];
const QUALITY_ALIAS_MAP = {
  '128k': '128k',
  '192k': '192k',
  '320k': '320k',
  flac: 'flac',
  flac24bit: 'flac24bit',
  '24bit': 'flac24bit',
  hires: 'flac24bit',
  atmos: 'flac24bit',
  atmos_plus: 'flac24bit',
  master: 'flac24bit',
};
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function normalizeQuality(raw) {
  const key = String(raw || '').trim().toLowerCase();
  return QUALITY_ALIAS_MAP[key] || '';
}

function refererForUrl(rawUrl) {
  const u = String(rawUrl || '').toLowerCase();
  if (u.includes('126.net') || u.includes('163.com')) return 'https://music.163.com/';
  if (u.includes('qq.com') || u.includes('gtimg.cn') || u.includes('qpic.cn')) return 'https://y.qq.com/';
  if (u.includes('kugou.com')) return 'https://www.kugou.com/';
  if (u.includes('kuwo.cn')) return 'https://www.kuwo.cn/';
  if (u.includes('migu.cn') || u.includes('migu.com')) return 'https://music.migu.cn/';
  return '';
}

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

function decompressBody(raw, contentEncoding) {
  const enc = String(contentEncoding || '').trim().toLowerCase();
  if (!enc || !raw.length) return raw;
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(raw);
    if (enc === 'br') return zlib.brotliDecompressSync(raw);
    if (enc === 'deflate') {
      try {
        return zlib.inflateSync(raw);
      } catch {
        return zlib.inflateRawSync(raw);
      }
    }
  } catch {
    return raw;
  }
  return raw;
}

function encodeFormData(formData) {
  const boundary = '----YoYoLxBoundary' + crypto.randomBytes(8).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(formData)) {
    if (v === undefined || v === null) continue;
    const header = `--${boundary}\r\nContent-Disposition: form-data; name="${String(k).replace(/"/g, '')}"\r\n\r\n`;
    parts.push(Buffer.from(header, 'utf8'));
    if (Buffer.isBuffer(v)) parts.push(v);
    else if (v instanceof Uint8Array || ArrayBuffer.isView(v)) parts.push(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
    else parts.push(Buffer.from(String(v), 'utf8'));
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function safeFetchRaw(targetUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 15000, redirects = 0, maxRedirects = MAX_REDIRECTS, signal = null } = {}) {
  return new Promise(async (resolve, reject) => {
    if (signal?.aborted) return reject(new Error('request aborted'));
    let u;
    try {
      u = await assertSafePublicUrl(targetUrl);
    } catch (err) {
      return reject(err);
    }
    if (signal?.aborted) return reject(new Error('request aborted'));
    const lib = u.protocol === 'https:' ? https : http;
    const reqHeaders = { ...headers };
    if (body !== null && body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(body));
    }
    let settled = false;
    const onAbort = () => {
      if (!settled) req.destroy(new Error('request aborted'));
    };
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const req = lib.request(u, { method, headers: reqHeaders, timeout: timeoutMs }, (res) => {
      const code = res.statusCode || 0;
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(code) && loc && maxRedirects > 0) {
        res.resume();
        cleanup();
        if (redirects >= maxRedirects) {
          settled = true;
          return reject(new Error('重定向次数过多'));
        }
        let nextUrl;
        try {
          nextUrl = new URL(loc, u).toString();
        } catch {
          settled = true;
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
        settled = true;
        return resolve(safeFetchRaw(nextUrl, { method: nextMethod, headers: nextHeaders, body: nextBody, timeoutMs, redirects: redirects + 1, maxRedirects, signal }));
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
        cleanup();
        if (settled) return;
        settled = true;
        const flatHeaders = {};
        for (const [k, v] of Object.entries(res.headers || {})) {
          if (Array.isArray(v)) flatHeaders[k.toLowerCase()] = v.join(', ');
          else if (v !== undefined) flatHeaders[k.toLowerCase()] = String(v);
        }
        const raw = decompressBody(Buffer.concat(chunks), flatHeaders['content-encoding']);
        if (flatHeaders['content-encoding'] && raw !== undefined) {
          delete flatHeaders['content-encoding'];
        }
        resolve({
          statusCode: code,
          statusMessage: res.statusMessage || '',
          headers: flatHeaders,
          raw,
        });
      });
    });
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', (err) => {
      cleanup();
      if (settled) return;
      settled = true;
      reject(err);
    });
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
    const rawQualityMap = {};
    const qualitys = [];
    for (const item of rawQ) {
      const rawToken = String(item || '').trim().toLowerCase();
      const canon = normalizeQuality(rawToken);
      if (!canon) continue;
      if (!qualitys.includes(canon)) qualitys.push(canon);
      // Prefer exact canonical token if the script declared it; otherwise keep the script's alias (e.g. "24bit").
      if (!rawQualityMap[canon] || rawToken === canon) rawQualityMap[canon] = rawToken;
    }
    out[key] = {
      name: String(v?.name || key),
      type: String(v?.type || 'music'),
      actions: Array.isArray(v?.actions) ? v.actions.map(String) : ['musicUrl'],
      qualitys: qualitys.length ? qualitys : ['128k'],
      rawQualityMap,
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
    const ac = new AbortController();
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
    } else if (opts.formData && typeof opts.formData === 'object') {
      const encoded = encodeFormData(opts.formData);
      body = encoded.body;
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['content-type'] = encoded.contentType;
      }
    } else if (opts.body !== undefined && opts.body !== null) {
      if (typeof opts.body === 'string') body = Buffer.from(opts.body, 'utf8');
      else if (Buffer.isBuffer(opts.body) || opts.body instanceof Uint8Array || ArrayBuffer.isView(opts.body)) {
        body = Buffer.from(opts.body.buffer, opts.body.byteOffset, opts.body.byteLength);
      } else {
        body = Buffer.from(JSON.stringify(opts.body), 'utf8');
        if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
          headers['content-type'] = 'application/json';
        }
      }
    }
    const maxRedirects = opts.follow_max !== undefined && Number.isFinite(Number(opts.follow_max))
      ? Math.max(0, Math.min(MAX_REDIRECTS, Math.floor(Number(opts.follow_max))))
      : MAX_REDIRECTS;
    const isBinary = opts.binary === true;
    const timeoutMs = Number.isFinite(opts.timeout) && opts.timeout > 0 ? Math.min(30000, Number(opts.timeout)) : 15000;
    safeFetchRaw(String(url), { method, headers, body, timeoutMs, maxRedirects, signal: ac.signal })
      .then((res) => {
        if (ac.signal.aborted) return;
        let parsed = res.raw;
        if (!isBinary) {
          const text = res.raw.toString('utf8');
          parsed = text;
          try {
            parsed = JSON.parse(text);
          } catch {}
        }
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
      ac.abort();
      finish(new Error('request aborted'));
    };
  };
}

async function loadScriptIntoSandbox(scriptRecord, timeoutMs = 8000) {
  const sandboxRequest = createSandboxRequest();
  const activeHttp = new Map();
  const pendingCalls = new Map();
  let nextCallId = 1;
  let declared = null;
  let hasRequestHandler = false;
  let inited = false;
  let failure = null;
  let updateAlert = null;
  let disposed = false;
  let wake = () => {};
  const ready = new Promise((resolve) => {
    wake = resolve;
  });

  const worker = new Worker(path.join(__dirname, 'lx-worker.cjs'), {
    workerData: { scriptRecord },
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const cancel of activeHttp.values()) {
      try {
        cancel();
      } catch {}
    }
    activeHttp.clear();
    for (const p of pendingCalls.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('脚本已卸载'));
    }
    pendingCalls.clear();
    worker.terminate().catch(() => {});
  };

  worker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'inited') {
      declared = msg.sources ?? null;
      hasRequestHandler = Boolean(msg.hasRequestHandler);
      inited = true;
      wake();
      return;
    }
    if (msg.type === 'updateAlert') {
      updateAlert = {
        log: String(msg.data?.log || ''),
        updateUrl: String(msg.data?.updateUrl || ''),
      };
      return;
    }
    if (msg.type === 'error') {
      if (!inited) {
        failure = String(msg.err || '脚本执行出错');
        wake();
      }
      return;
    }
    if (msg.type === 'http') {
      const { reqId, url, opts } = msg;
      const isBinary = Boolean(opts && opts.binary === true);
      const cancel = sandboxRequest(url, opts || {}, (err, resp, body) => {
        activeHttp.delete(reqId);
        if (disposed) return;
        try {
          worker.postMessage({
            type: 'http-res',
            reqId,
            isBinary,
            err: err ? (err.message || String(err)) : null,
            resp: err ? null : resp,
            body: err ? null : body,
          });
        } catch {}
      });
      activeHttp.set(reqId, cancel);
      return;
    }
    if (msg.type === 'http-cancel') {
      const cancel = activeHttp.get(msg.reqId);
      if (cancel) {
        activeHttp.delete(msg.reqId);
        try {
          cancel();
        } catch {}
      }
      return;
    }
    if (msg.type === 'call-res') {
      const entry = pendingCalls.get(msg.callId);
      if (!entry) return;
      pendingCalls.delete(msg.callId);
      clearTimeout(entry.timer);
      if (msg.err) entry.reject(new Error(String(msg.err)));
      else entry.resolve(msg.result);
    }
  });

  worker.on('error', (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (!inited) {
      failure = msg;
      wake();
    }
    for (const p of pendingCalls.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(`脚本线程异常: ${msg}`));
    }
    pendingCalls.clear();
  });

  worker.on('exit', () => {
    if (!inited) wake();
    for (const p of pendingCalls.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('脚本线程已退出'));
    }
    pendingCalls.clear();
  });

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
  if (!hasRequestHandler) {
    dispose();
    throw new Error('脚本未注册 lx.on("request") 回调');
  }
  const sources = sanitizeSources(declared);
  if (!Object.keys(sources).length) {
    dispose();
    throw new Error('脚本未声明支持的音源平台（wy/tx/kg/kw/mg）');
  }

  return {
    sources,
    dispose,
    getUpdateAlert: () => updateAlert,
    call(payload, callTimeoutMs = 15000) {
      if (disposed) return Promise.reject(new Error('脚本已卸载'));
      const callId = nextCallId++;
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          if (pendingCalls.has(callId)) {
            pendingCalls.delete(callId);
            reject(new Error('脚本响应超时'));
          }
        }, callTimeoutMs + 500);
        pendingCalls.set(callId, { resolve, reject, timer: t });
        try {
          worker.postMessage({ type: 'call', callId, payload, callTimeoutMs });
        } catch (err) {
          pendingCalls.delete(callId);
          clearTimeout(t);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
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

function makeLxTrack(
  platform,
  nativeId,
  {
    title,
    artist,
    album,
    duration,
    coverUrl,
    songId = '',
    albumId = '',
    albumMid = '',
    mediaMid = '',
    audioId = '',
    qualities = [],
    hashes = null,
  },
  makeTrackId,
) {
  const cleanId = String(nativeId || '').trim();
  if (!cleanId || !title) return null;
  const cleanQualities = [...new Set((Array.isArray(qualities) ? qualities : []).map(normalizeQuality).filter(Boolean))];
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
      qualities: cleanQualities,
      ...(hashes && typeof hashes === 'object' ? { hashes } : {}),
      title: stripTags(title),
      artist: stripTags(artist),
      album: stripTags(album),
      duration: Math.max(0, Number(duration) || 0),
      coverUrl: coverUrl || '',
    },
  };
}

function buildLxSearchUrl(platform, query, limit, page = 1) {
  const enc = encodeURIComponent(String(query || '').trim());
  const lim = Math.min(50, Math.max(1, Number(limit) || 30));
  const p = Math.max(1, Math.floor(Number(page) || 1));
  if (platform === 'wy') return `https://music.163.com/api/cloudsearch/pc?s=${enc}&type=1&limit=${lim}&offset=${(p - 1) * lim}`;
  if (platform === 'kg') return `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${enc}&page=${p}&pagesize=${lim}&showtype=1`;
  if (platform === 'tx') return `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&p=${p}&n=${lim}&w=${enc}`;
  if (platform === 'kw') return `https://search.kuwo.cn/r.s?all=${enc}&ft=music&itemset=web_2013&client=kt&pn=${p - 1}&rn=${lim}&rformat=json&encoding=utf8`;
  if (platform === 'mg') return `https://pd.musicapp.migu.cn/MIGUM3.0/v1.0/content/search_all.do?text=${enc}&pageNo=${p}&pageSize=${lim}&searchSwitch=%7B%22song%22%3A1%7D`;
  return '';
}

async function searchLxSongs(platform, query, limit, makeTrackId, page = 1) {
  const q = String(query || '').trim();
  if (!q) return [];
  const lim = Math.min(50, Math.max(1, Number(limit) || 30));
  const p = Math.max(1, Math.floor(Number(page) || 1));
  if (platform === 'all') {
    const perPlat = Math.max(4, Math.ceil(lim / 3));
    const lists = await Promise.all(
      SUPPORTED_PLATFORMS.map(async (plat) => {
        try {
          return await withTimeout(searchLxSongs(plat, q, perPlat, makeTrackId, p), 6000, '搜索超时');
        } catch {
          return [];
        }
      }),
    );
    const merged = [];
    const seen = new Set();
    const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0);
    for (let i = 0; i < maxLen && merged.length < lim; i += 1) {
      for (const list of lists) {
        const item = list[i];
        if (!item) continue;
        const key = `${normalizeMatchText(item.title)}|${normalizeMatchText(item.artist)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
        if (merged.length >= lim) break;
      }
    }
    return merged;
  }
  const enc = encodeURIComponent(q);

  if (platform === 'wy') {
    const json = await catalogFetchJson(
      buildLxSearchUrl('wy', q, lim, p),
      'https://music.163.com/',
    );
    const list = json?.result?.songs;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const qualities = [];
        if (s.l || s.m) qualities.push('128k');
        if (s.h) qualities.push('320k');
        if (s.sq) qualities.push('flac');
        if (s.hr) qualities.push('flac24bit');
        return makeLxTrack(
          'wy',
          s.id,
          {
            title: s.name,
            artist: (s.ar || s.artists || []).map((a) => a.name).filter(Boolean).join(' / '),
            album: s.al?.name || s.album?.name || '',
            duration: Number(s.dt || s.duration || 0) / 1000,
            coverUrl: normalizeCover(s.al?.picUrl || s.album?.picUrl),
            albumId: s.al?.id || s.album?.id || '',
            qualities,
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  if (platform === 'kg') {
    const json = await catalogFetchJson(
      buildLxSearchUrl('kg', q, lim, p),
    );
    const list = json?.data?.info;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const h128 = String(s.hash || '').trim().toLowerCase();
        const h320 = String(s['320hash'] || s.hqhash || '').trim().toLowerCase();
        const hFlac = String(s.sqhash || '').trim().toLowerCase();
        const h24 = String(s.highhash || '').trim().toLowerCase();
        const hash = h128 || h320 || hFlac || h24;
        const hashes = {};
        const qualities = [];
        if (h128) { hashes['128k'] = h128; qualities.push('128k'); }
        if (h320) { hashes['320k'] = h320; qualities.push('320k'); }
        if (hFlac) { hashes.flac = hFlac; qualities.push('flac'); }
        if (h24) { hashes.flac24bit = h24; qualities.push('flac24bit'); }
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
            qualities,
            hashes,
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  if (platform === 'tx') {
    const json = await catalogFetchJson(
      buildLxSearchUrl('tx', q, lim, p),
      'https://y.qq.com/',
    );
    const list = json?.data?.song?.list;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const mid = String(s.songmid || s.mid || '');
        const albummid = String(s.albummid || s.album?.mid || '');
        const f = s.file || {};
        const qualities = [];
        if (Number(s.size128 || f.size_128mp3 || 0) > 0) qualities.push('128k');
        if (Number(s.size320 || f.size_320mp3 || 0) > 0) qualities.push('320k');
        if (Number(s.sizeflac || f.size_flac || 0) > 0) qualities.push('flac');
        if (Number(s.sizehires || f.size_hires || 0) > 0) qualities.push('flac24bit');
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
            qualities,
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  if (platform === 'kw') {
    const json = await catalogFetchJson(
      buildLxSearchUrl('kw', q, lim, p),
    );
    const list = json?.abslist;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const rid = String(s.MUSICRID || '').replace(/^MUSIC_/i, '');
        const minfo = String(s.N_MINFO || s.MINFO || '').toLowerCase();
        const qualities = [];
        if (minfo.includes('128kmp3')) qualities.push('128k');
        if (minfo.includes('320kmp3')) qualities.push('320k');
        if (minfo.includes('2000kflac')) qualities.push('flac');
        if (minfo.includes('4000kflac') || minfo.includes('2000kape')) qualities.push('flac24bit');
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
            qualities,
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  if (platform === 'mg') {
    const json = await catalogFetchJson(
      buildLxSearchUrl('mg', q, lim, p),
      'https://music.migu.cn/',
    );
    const list = json?.songResultData?.result;
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => {
        const cid = String(s.copyrightId || s.id || '');
        const formats = Array.isArray(s.newRateFormats) ? s.newRateFormats : (Array.isArray(s.rateFormats) ? s.rateFormats : []);
        const qualities = [];
        for (const fmt of formats) {
          const ft = String(fmt?.formatType || '').toUpperCase();
          if (ft === 'PQ') qualities.push('128k');
          else if (ft === 'HQ') qualities.push('320k');
          else if (ft === 'SQ') qualities.push('flac');
          else if (ft === 'ZQ' || ft === 'ZQ24') qualities.push('flac24bit');
        }
        const img = Array.isArray(s.imgItems) ? (s.imgItems[s.imgItems.length - 1]?.img || s.imgItems[0]?.img || '') : '';
        return makeLxTrack(
          'mg',
          cid,
          {
            title: s.name || '',
            artist: (s.singers || []).map((a) => a.name).filter(Boolean).join(' / '),
            album: (s.albums || [])[0]?.name || '',
            duration: Number(s.duration || 0),
            coverUrl: normalizeCover(img),
            songId: String(s.id || cid),
            albumId: (s.albums || [])[0]?.id || '',
            qualities,
          },
          makeTrackId,
        );
      })
      .filter(Boolean);
  }

  throw new Error(`不支持的搜索平台: ${platform}`);
}

function buildMusicInfo(meta, quality = '') {
  const platform = String(meta.platform || '');
  const nativeId = String(meta.nativeId || '');
  const dur = Math.max(0, Math.round(Number(meta.duration) || 0));
  const mm = String(Math.floor(dur / 60)).padStart(2, '0');
  const ss = String(dur % 60).padStart(2, '0');
  const singer = String(meta.artist || '');
  const kgHash = platform === 'kg'
    ? String((quality && meta.hashes?.[quality]) || meta.hashes?.['128k'] || nativeId)
    : '';
  const qualities = Array.isArray(meta.qualities) ? meta.qualities : [];
  const _qualitys = {};
  const types = [];
  for (const q of qualities) {
    const norm = normalizeQuality(q);
    if (!norm || _qualitys[norm]) continue;
    const item = { type: norm, size: '' };
    if (platform === 'kg' && meta.hashes?.[norm]) item.hash = meta.hashes[norm];
    _qualitys[norm] = item;
    types.push(item);
  }
  return {
    name: String(meta.title || ''),
    title: String(meta.title || ''),
    singer,
    artist: singer,
    source: platform,
    platform,
    songmid: platform === 'kg' ? kgHash : nativeId,
    songId: (platform === 'tx' || platform === 'mg') && meta.songId ? String(meta.songId) : nativeId,
    songid: nativeId,
    musicId: nativeId,
    musicid: nativeId,
    id: platform === 'kg' ? kgHash : nativeId,
    mid: nativeId,
    rid: nativeId,
    copyrightId: nativeId,
    interval: `${mm}:${ss}`,
    duration: dur,
    albumName: String(meta.album || ''),
    album: String(meta.album || ''),
    albumId: String(meta.albumId || ''),
    img: String(meta.coverUrl || ''),
    types,
    meta: {
      songId: (platform === 'tx' || platform === 'mg') && meta.songId ? String(meta.songId) : nativeId,
      albumName: String(meta.album || ''),
      picUrl: String(meta.coverUrl || ''),
      _qualitys,
    },
    ...(platform === 'kg' ? { hash: kgHash, ...(meta.audioId ? { audioId: String(meta.audioId) } : {}) } : {}),
    ...(platform === 'tx' ? { strMediaMid: String(meta.mediaMid || ''), albumMid: String(meta.albumMid || '') } : {}),
  };
}

function buildQualityChain(scriptSupported, songQualities = [], preferred = '320k') {
  const scriptList = [...new Set((Array.isArray(scriptSupported) ? scriptSupported : []).map(normalizeQuality).filter(Boolean))];
  if (!scriptList.length) return ['128k'];
  const songList = [...new Set((Array.isArray(songQualities) ? songQualities : []).map(normalizeQuality).filter(Boolean))];
  const intersected = songList.length ? scriptList.filter((q) => songList.includes(q)) : [];
  const pool = intersected.length ? intersected : scriptList;

  const pref = normalizeQuality(preferred) || '320k';
  const idx = LX_QUALITIES.indexOf(pref);
  const startIdx = idx >= 0 ? idx : LX_QUALITIES.indexOf('320k');
  const chain = [];
  for (let i = startIdx; i >= 0; i--) {
    if (pool.includes(LX_QUALITIES[i])) chain.push(LX_QUALITIES[i]);
  }
  for (let i = startIdx + 1; i < LX_QUALITIES.length; i++) {
    if (pool.includes(LX_QUALITIES[i])) chain.push(LX_QUALITIES[i]);
  }
  return chain.length ? chain : [pool[0]];
}

function pickQuality(supported, preferred = '320k', songQualities = []) {
  return buildQualityChain(supported, songQualities, preferred)[0];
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

function stripSubtitle(str) {
  return String(str || '')
    .replace(/[\(（\[【《][^\)）\]】》]*[\)）\]】》]/g, '')
    .trim();
}

function matchFallbackCandidate(candidates, target) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const targetTitle = String(target?.title || '').trim();
  const fTargetTitle = normalizeMatchText(targetTitle);
  if (!fTargetTitle) return null;
  const fTargetBase = normalizeMatchText(stripSubtitle(targetTitle));
  const targetArtist = String(target?.artist || '').trim();
  const fTargetArtist = normalizeMatchText(targetArtist);
  const fTargetAlbum = normalizeMatchText(target?.album || '');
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
    const fCandBase = normalizeMatchText(stripSubtitle(candTitle));
    const fCandAlbum = normalizeMatchText(cand?.album || '');
    const titleExact = fCandTitle === fTargetTitle;
    const baseExact = !titleExact && fTargetBase && fCandBase && fCandBase === fTargetBase;
    const titleContains = !titleExact && !baseExact && (fCandTitle.includes(fTargetTitle) || fTargetTitle.includes(fCandTitle));
    const artistOk = artistsOverlap(candArtist, targetArtist);
    const durBonus = (targetDur > 0 && candDur > 0) ? Math.max(0, 5 - Math.abs(candDur - targetDur)) : 0;

    let score = 0;
    if (titleExact && artistOk) {
      score = 100 + durBonus;
    } else if (baseExact && artistOk) {
      score = 90 + durBonus;
    } else if (titleContains && fTargetArtist && fCandArtist === fTargetArtist) {
      score = 70;
    } else if (titleExact && !fTargetArtist) {
      score = 60;
    }

    if (score > 0 && fTargetAlbum && fCandAlbum && (fCandAlbum === fTargetAlbum || fCandAlbum.includes(fTargetAlbum) || fTargetAlbum.includes(fCandAlbum))) {
      score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best ? { ...best, _matchScore: bestScore } : null;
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
  const headers = { 'User-Agent': BROWSER_UA };
  const ref = refererForUrl(audioUrl);
  if (ref) headers.Referer = ref;
  try {
    const res = await safeFetchRaw(audioUrl, { method: 'HEAD', headers, timeoutMs });
    if (res.statusCode >= 200 && res.statusCode < 400) return res.statusCode;
  } catch {}
  const res = await safeFetchRaw(audioUrl, {
    method: 'GET',
    headers: { ...headers, Range: 'bytes=0-1' },
    timeoutMs,
  });
  return res.statusCode;
}

async function verifyAudioUrlPlayable(audioUrl, timeoutMs = 2500) {
  const headers = { 'User-Agent': BROWSER_UA, Range: 'bytes=0-15' };
  const ref = refererForUrl(audioUrl);
  if (ref) headers.Referer = ref;
  const res = await safeFetchRaw(audioUrl, { method: 'GET', headers, timeoutMs });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`上游音频链接不可用 (HTTP ${res.statusCode})`);
  }
  const ct = String(res.headers['content-type'] || '').toLowerCase();
  if (/^(text\/|application\/(?:json|xml|xhtml|javascript))/.test(ct)) {
    throw new Error(`上游返回非音频内容 (${ct.split(';')[0]})`);
  }
  const head = res.raw.slice(0, 16).toString('utf8').trimStart();
  if (head.startsWith('<') || head.startsWith('{')) {
    throw new Error('上游返回网页或 JSON 错误页而非音频');
  }
  return true;
}

// ============================================================================
// Manager Factory
// ============================================================================
function createLxManager({ sessionsDir, readJsonFile, writeJsonFile, makeTrackId, verifyUrl = verifyAudioUrlPlayable }) {
  const storeFile = path.join(sessionsDir, 'lx-scripts.json');
  const otherSourceFile = path.join(sessionsDir, 'lx-other-source-cache.json');
  const OTHER_SOURCE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const OTHER_SOURCE_MAX = 500;
  let store = readJsonFile(storeFile, { activeId: '', scripts: [] });
  if (!Array.isArray(store.scripts)) store.scripts = [];
  let otherSourceCache = readJsonFile(otherSourceFile, {});
  if (!otherSourceCache || typeof otherSourceCache !== 'object' || Array.isArray(otherSourceCache)) {
    otherSourceCache = {};
  }
  let runtime = null;
  let runtimeScriptId = '';
  const backupRuntimes = new Map();
  const inFlightAudio = new Map();
  const resolvingStatus = new Map();
  const probeTrackCache = new Map();
  const platformHealth = new Map();
  const LX_PLATFORM_LABELS = { wy: '网易云', tx: 'QQ', kg: '酷狗', kw: '酷我', mg: '咪咕' };

  function formatQualityLabel(q) {
    const val = String(q || '').toLowerCase();
    if (val === 'flac') return 'FLAC';
    if (val === 'flac24bit') return 'FLAC 24bit';
    return val || '';
  }

  function setResolveStatus(trackId, text) {
    const id = String(trackId || '').trim();
    const msg = String(text || '').trim();
    if (!id || !msg) return;
    resolvingStatus.set(id, { text: msg, updatedAt: Date.now() });
  }

  function clearResolveStatus(trackId) {
    const id = String(trackId || '').trim();
    if (id) resolvingStatus.delete(id);
  }

  function persistOtherSourceCache() {
    const entries = Object.entries(otherSourceCache);
    if (entries.length > OTHER_SOURCE_MAX) {
      entries.sort((a, b) => (Number(a[1]?.savedAt) || 0) - (Number(b[1]?.savedAt) || 0));
      for (const [k] of entries.slice(0, entries.length - OTHER_SOURCE_MAX)) {
        delete otherSourceCache[k];
      }
    }
    writeJsonFile(otherSourceFile, otherSourceCache);
  }

  function getCachedOtherSource(platform, nativeId) {
    if (!platform || !nativeId) return null;
    const key = `${platform}|${nativeId}`;
    const item = otherSourceCache[key];
    if (!item) return null;
    if (Date.now() - (Number(item.savedAt) || 0) > OTHER_SOURCE_TTL_MS) {
      delete otherSourceCache[key];
      return null;
    }
    return item;
  }

  function setCachedOtherSource(excludePlatform, nativeId, entry) {
    if (!excludePlatform || !nativeId || !entry) return;
    otherSourceCache[`${excludePlatform}|${nativeId}`] = {
      platform: entry.platform,
      meta: entry.meta,
      score: entry.score || 0,
      savedAt: Date.now(),
    };
    persistOtherSourceCache();
  }

  function deleteCachedOtherSource(excludePlatform, nativeId) {
    const key = `${excludePlatform}|${nativeId}`;
    if (otherSourceCache[key]) {
      delete otherSourceCache[key];
      persistOtherSourceCache();
    }
  }

  function clearScriptHealth(scriptId) {
    const prefix = `${scriptId}|`;
    for (const k of platformHealth.keys()) {
      if (k.startsWith(prefix)) platformHealth.delete(k);
    }
  }

  function isPlatformInCooldown(scriptId, platform) {
    const entry = platformHealth.get(`${scriptId}|${platform}`);
    return Boolean(entry && entry.cooldownUntil > Date.now());
  }

  function recordPlatformSuccess(scriptId, platform) {
    platformHealth.delete(`${scriptId}|${platform}`);
  }

  function recordPlatformFailure(scriptId, platform) {
    const key = `${scriptId}|${platform}`;
    const now = Date.now();
    const prev = platformHealth.get(key);
    if (!prev || now - prev.firstFailAt > 5 * 60_000) {
      platformHealth.set(key, { failures: 1, firstFailAt: now, cooldownUntil: 0 });
      return;
    }
    const failures = prev.failures + 1;
    const cooldownUntil = failures >= 3 ? now + 2 * 60_000 : prev.cooldownUntil;
    platformHealth.set(key, { failures, firstFailAt: prev.firstFailAt, cooldownUntil });
  }

  function disposeBackupRuntime(id) {
    const rt = backupRuntimes.get(id);
    if (rt) {
      rt.dispose?.();
      backupRuntimes.delete(id);
    }
  }

  async function ensureBackupRuntime(script) {
    if (backupRuntimes.has(script.id)) return backupRuntimes.get(script.id);
    const loaded = await loadScriptIntoSandbox(script);
    backupRuntimes.set(script.id, loaded);
    return loaded;
  }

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
      updateAlert: (runtime && runtimeScriptId === store.activeId) ? (runtime.getUpdateAlert?.() || null) : null,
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
    clearScriptHealth(tempRecord.id);
    disposeBackupRuntime(tempRecord.id);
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
      clearScriptHealth(found.id);
      disposeBackupRuntime(found.id);
      runtime?.dispose?.();
      runtime = loaded;
      runtimeScriptId = found.id;
      persist();
      return statusPayload();
    }
    if (subpath === '/scripts/remove' && method === 'POST') {
      const id = String(body.id || '');
      store.scripts = store.scripts.filter((s) => s.id !== id);
      clearScriptHealth(id);
      disposeBackupRuntime(id);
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
      const limit = Math.min(50, Math.max(1, Number(query.get('limit')) || 30));
      const page = Math.max(1, Math.floor(Number(query.get('page')) || 1));
      const tracks = await searchLxSongs(platform, q, limit, makeTrackId, page);
      return {
        tracks,
        page,
        limit,
        hasMore: tracks.length > 0 && (platform === 'all' || tracks.length >= Math.min(limit, 10)),
      };
    }
    if (subpath === '/audio-status' && method === 'GET') {
      const trackId = String(query.get('trackId') || '').trim();
      const entry = trackId ? resolvingStatus.get(trackId) : null;
      if (entry && Date.now() - entry.updatedAt > 30000) {
        resolvingStatus.delete(trackId);
        return { resolving: false, status: '' };
      }
      return { resolving: Boolean(entry), status: entry ? entry.text : '' };
    }
    async function resolveOnPlatform(rt, sourceDecl, platform, meta, preferred, callTimeoutMs = 10000, maxQualities = 0, onQuality = null) {
      const fullChain = buildQualityChain(sourceDecl.qualitys, meta?.qualities, preferred);
      const chain = maxQualities > 0 ? fullChain.slice(0, maxQualities) : fullChain;
      let lastErr = new Error('未获取到可播放链接');
      for (const quality of chain) {
        if (onQuality) onQuality(quality);
        const reqType = sourceDecl.rawQualityMap?.[quality] || quality;
        const musicInfo = buildMusicInfo({ ...meta, platform }, quality);
        try {
          const rawRes = await rt.call(
            { source: platform, action: 'musicUrl', info: { type: reqType, musicInfo } },
            callTimeoutMs,
          );
          const url = await validateAudioUrl(rawRes);
          await verifyUrl(url);
          return { url, quality };
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
        }
      }
      throw lastErr;
    }

    async function resolveFallbackAudio(rt, script, params, onStatus = null) {
      const title = String(params?.title || params?.name || '').trim();
      const artist = String(params?.artist || params?.singer || '').trim();
      const album = String(params?.album || params?.albumName || '').trim();
      const duration = Number(params?.duration) || 0;
      const excludePlatform = String(params?.excludePlatform || '').toLowerCase();
      const nativeId = String(params?.nativeId || params?.songmid || '').trim();
      const preferred = normalizeQuality(params?.quality) || '320k';
      if (!title) throw new Error('缺少曲目名称，无法跨源换源');

      const cached = getCachedOtherSource(excludePlatform, nativeId);
      if (cached && script.sources?.[cached.platform]) {
        try {
          const platLabel = LX_PLATFORM_LABELS[cached.platform] || cached.platform;
          const resolved = await resolveOnPlatform(
            rt,
            script.sources[cached.platform],
            cached.platform,
            cached.meta,
            preferred,
            8000,
            2,
            (q) => onStatus?.(`正在跨源切换至 ${platLabel}（${formatQualityLabel(q)}）…`),
          );
          recordPlatformSuccess(script.id, cached.platform);
          return { ...resolved, platform: cached.platform, fallback: true, otherSourceCached: true };
        } catch {
          deleteCachedOtherSource(excludePlatform, nativeId);
        }
      }

      const platforms = SUPPORTED_PLATFORMS.filter(
        (p) => p !== excludePlatform && script.sources?.[p],
      );
      if (!platforms.length) throw new Error('当前脚本没有可用于换源的其他平台');

      onStatus?.('主源不可用，正在搜索其他平台换源…');
      const searchQuery = artist ? `${title} ${artist}` : title;
      const searchResults = await Promise.all(
        platforms.map(async (plat) => {
          try {
            const list = await withTimeout(
              searchLxSongs(plat, searchQuery, 15, makeTrackId),
              4000,
              '搜索超时',
            );
            const matched = matchFallbackCandidate(list, { title, artist, album, duration });
            return matched ? { plat, matched, score: matched._matchScore || 0 } : null;
          } catch {
            return null;
          }
        }),
      );

      const ranked = searchResults
        .filter(Boolean)
        .sort((a, b) => (b.score || 0) - (a.score || 0));

      let lastErr = new Error('跨源换源未找到可播放曲目');
      for (const entry of ranked) {
        const { plat, matched, score } = entry;
        const sourceDecl = script.sources?.[plat];
        if (!sourceDecl) continue;
        try {
          const meta = matched.meta || matched;
          const platLabel = LX_PLATFORM_LABELS[plat] || plat;
          const resolved = await resolveOnPlatform(
            rt,
            sourceDecl,
            plat,
            meta,
            preferred,
            8000,
            2,
            (q) => onStatus?.(`正在跨源切换至 ${platLabel}（${formatQualityLabel(q)}）…`),
          );
          recordPlatformSuccess(script.id, plat);
          setCachedOtherSource(excludePlatform, nativeId, { platform: plat, meta, score });
          return { ...resolved, platform: plat, fallback: true };
        } catch (err) {
          recordPlatformFailure(script.id, plat);
          lastErr = err instanceof Error ? err : new Error(String(err));
        }
      }
      throw lastErr;
    }

    if (subpath === '/audio' && method === 'POST') {
      const { runtime: rt, script } = await ensureRuntime();
      const platform = String(body.platform || '').toLowerCase();
      const preferred = normalizeQuality(body.quality) || '320k';
      const trackId = String(body.trackId || '').trim();
      const report = (msg) => setResolveStatus(trackId, msg);
      const dedupKey = `${script.id}|${platform}|${String(body.nativeId || body.songmid || body.title || '')}|${preferred}`;
      if (inFlightAudio.has(dedupKey)) return inFlightAudio.get(dedupKey);

      const tryPrimary = async () => {
        const sourceDecl = script.sources?.[platform];
        if (!sourceDecl) {
          throw new Error(`当前脚本「${script.name}」不支持平台: ${platform}`);
        }
        try {
          const platLabel = LX_PLATFORM_LABELS[platform] || platform;
          const res = await resolveOnPlatform(
            rt,
            sourceDecl,
            platform,
            body,
            preferred,
            10000,
            0,
            (q) => report(`正在解析 ${platLabel}（${formatQualityLabel(q)}）…`),
          );
          recordPlatformSuccess(script.id, platform);
          return { ...res, platform };
        } catch (err) {
          recordPlatformFailure(script.id, platform);
          throw err instanceof Error ? err : new Error(String(err));
        }
      };

      const tryFallback = async () => {
        if (!body.title && !body.name) return null;
        try {
          return await resolveFallbackAudio(
            rt,
            script,
            {
              title: body.title || body.name,
              artist: body.artist || body.singer || '',
              album: body.album || body.albumName || '',
              duration: body.duration || 0,
              excludePlatform: platform,
              nativeId: body.nativeId || body.songmid || '',
              quality: preferred,
            },
            report,
          );
        } catch {
          return null;
        }
      };

      const tryBackups = async () => {
        for (const backup of store.scripts) {
          if (backup.id === script.id) continue;
          const backupDecl = backup.sources?.[platform];
          if (!backupDecl) continue;
          try {
            report(`正在尝试备用脚本「${backup.name}」…`);
            const backupRt = await ensureBackupRuntime(backup);
            const res = await resolveOnPlatform(
              backupRt,
              backupDecl,
              platform,
              body,
              preferred,
              8000,
              2,
              (q) => report(`正在尝试备用脚本「${backup.name}」（${formatQualityLabel(q)}）…`),
            );
            return { ...res, platform, backupScript: backup.name };
          } catch {}
        }
        return null;
      };

      const task = (async () => {
        const cooledDown = Boolean(script.sources?.[platform]) && isPlatformInCooldown(script.id, platform);
        let primaryErr = null;

        if (!cooledDown) {
          try {
            return await tryPrimary();
          } catch (err) {
            primaryErr = err;
          }
        }

        const fb = await tryFallback();
        if (fb) return fb;

        const backupRes = await tryBackups();
        if (backupRes) return backupRes;

        if (cooledDown) {
          try {
            return await tryPrimary();
          } catch (err) {
            primaryErr = err;
          }
        }

        throw primaryErr || new Error('未获取到可播放链接');
      })();

      inFlightAudio.set(dedupKey, task);
      try {
        return await task;
      } finally {
        clearResolveStatus(trackId);
        if (inFlightAudio.get(dedupKey) === task) inFlightAudio.delete(dedupKey);
      }
    }
    if (subpath === '/fallback-audio' && method === 'POST') {
      const { runtime: rt, script } = await ensureRuntime();
      const trackId = String(body.trackId || '').trim();
      try {
        return await resolveFallbackAudio(rt, script, body, (msg) => setResolveStatus(trackId, msg));
      } finally {
        clearResolveStatus(trackId);
      }
    }
    if (subpath === '/lyric' && method === 'POST') {
      const { runtime: rt, script } = await ensureRuntime();
      const platform = String(body.platform || '').toLowerCase();
      const sourceDecl = script.sources?.[platform];
      if (!sourceDecl || !Array.isArray(sourceDecl.actions) || !sourceDecl.actions.includes('lyric')) {
        return { lyrics: '', tlyric: '', rlyric: '', lxlyric: '' };
      }
      const musicInfo = buildMusicInfo(body);
      try {
        const raw = await rt.call({ source: platform, action: 'lyric', info: { musicInfo } }, 8000);
        if (typeof raw === 'string') return { lyrics: raw, tlyric: '', rlyric: '', lxlyric: '' };
        return {
          lyrics: String(raw?.lyric || raw?.lyrics || ''),
          tlyric: String(raw?.tlyric || ''),
          rlyric: String(raw?.rlyric || ''),
          lxlyric: String(raw?.lxlyric || ''),
        };
      } catch {
        return { lyrics: '', tlyric: '', rlyric: '', lxlyric: '' };
      }
    }
    if (subpath === '/pic' && method === 'POST') {
      const { runtime: rt, script } = await ensureRuntime();
      const platform = String(body.platform || '').toLowerCase();
      const sourceDecl = script.sources?.[platform];
      if (!sourceDecl || !Array.isArray(sourceDecl.actions) || !sourceDecl.actions.includes('pic')) {
        return { url: '' };
      }
      const musicInfo = buildMusicInfo(body);
      try {
        const raw = await rt.call({ source: platform, action: 'pic', info: { musicInfo } }, 8000);
        const url = await validateAudioUrl(raw);
        return { url };
      } catch {
        return { url: '' };
      }
    }
    if (subpath === '/lyrics' && method === 'GET') {
      return { lyrics: '' };
    }
    throw new Error('Unknown LX Music route');
  }

  function dispose() {
    runtime?.dispose?.();
    runtime = null;
    runtimeScriptId = '';
    for (const rt of backupRuntimes.values()) rt?.dispose?.();
    backupRuntimes.clear();
  }

  return { handleLx, assertSafePublicUrl, dispose };
}

module.exports = {
  createLxManager,
  assertSafePublicUrl,
  matchFallbackCandidate,
  validateAudioUrl,
  normalizeQuality,
  buildQualityChain,
  buildMusicInfo,
  buildLxSearchUrl,
  loadScriptIntoSandbox,
  decompressBody,
  encodeFormData,
};
