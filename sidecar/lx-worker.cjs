'use strict';

// Worker thread runner for untrusted LX Music custom source scripts.
// Network I/O stays in the main sidecar thread so SSRF guards and abort signals remain centralized.
const { parentPort, workerData } = require('worker_threads');
const vm = require('vm');
const crypto = require('crypto');
const zlib = require('zlib');

const scriptRecord = workerData?.scriptRecord || {};
const EVENT_NAMES = { inited: 'inited', request: 'request', updateAlert: 'updateAlert' };
const handlers = new Map();
const pendingHttp = new Map();
let nextReqId = 1;
let inited = false;

const activeTimers = new Set();
const activeIntervals = new Set();

function toBuf(input, enc) {
  if (Buffer.isBuffer(input)) return Buffer.from(input);
  if (input instanceof Uint8Array) return Buffer.from(input);
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (Array.isArray(input)) return Buffer.from(input);
  return Buffer.from(String(input ?? ''), enc || 'utf8');
}

function createLxUtils() {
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

function sanitizeOptsForPost(opts) {
  const safe = {};
  if (opts && typeof opts === 'object') {
    for (const [k, v] of Object.entries(opts)) {
      if (typeof v === 'function') continue;
      if (Buffer.isBuffer(v)) safe[k] = Buffer.from(v);
      else safe[k] = v;
    }
  }
  return safe;
}

function workerRequest(url, optionsOrCb, maybeCb) {
  const opts = optionsOrCb && typeof optionsOrCb === 'object' ? optionsOrCb : {};
  const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
  const reqId = nextReqId++;
  let settled = false;
  const finish = (err, resp, body) => {
    if (settled) return;
    settled = true;
    pendingHttp.delete(reqId);
    if (typeof cb === 'function') {
      try {
        cb(err, resp, body);
      } catch {}
    }
  };
  pendingHttp.set(reqId, finish);
  parentPort.postMessage({
    type: 'http',
    reqId,
    url: String(url),
    opts: sanitizeOptsForPost(opts),
  });
  return () => {
    if (settled) return;
    parentPort.postMessage({ type: 'http-cancel', reqId });
    finish(new Error('request aborted'));
  };
}

const lx = {
  version: '2.0.0',
  env: 'desktop',
  currentScriptInfo: {
    name: scriptRecord.name || '',
    description: scriptRecord.description || '',
    version: scriptRecord.version || '',
    author: scriptRecord.author || '',
    homepage: scriptRecord.homepage || '',
    rawScript: scriptRecord.code || '',
  },
  EVENT_NAMES,
  request: workerRequest,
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
      inited = true;
      const reqCount = (handlers.get(EVENT_NAMES.request) || []).length;
      parentPort.postMessage({
        type: 'inited',
        sources: data?.sources ?? null,
        hasRequestHandler: reqCount > 0,
      });
    } else if (event === EVENT_NAMES.updateAlert) {
      parentPort.postMessage({
        type: 'updateAlert',
        data: {
          log: String(data?.log || ''),
          updateUrl: String(data?.updateUrl || ''),
        },
      });
    }
    return Promise.resolve();
  },
  utils: createLxUtils(),
};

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
const safeSetInterval = (fn, delay, ...args) => {
  const ms = Math.max(1000, Number(delay) || 1000);
  const id = setInterval(() => {
    try {
      if (typeof fn === 'function') fn(...args);
    } catch {}
  }, ms);
  if (typeof id?.unref === 'function') id.unref();
  activeIntervals.add(id);
  return id;
};
const safeClearInterval = (id) => {
  activeIntervals.delete(id);
  clearInterval(id);
};

parentPort.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'http-res') {
    const finish = pendingHttp.get(msg.reqId);
    if (!finish) return;
    if (msg.err) {
      finish(new Error(String(msg.err)));
      return;
    }
    const resp = msg.resp || {};
    if (resp.raw instanceof Uint8Array || ArrayBuffer.isView(resp.raw)) {
      resp.raw = Buffer.from(resp.raw.buffer, resp.raw.byteOffset, resp.raw.byteLength);
    }
    if (msg.isBinary && (resp.body instanceof Uint8Array || ArrayBuffer.isView(resp.body))) {
      resp.body = Buffer.from(resp.body.buffer, resp.body.byteOffset, resp.body.byteLength);
    }
    const body = msg.isBinary && (msg.body instanceof Uint8Array || ArrayBuffer.isView(msg.body))
      ? Buffer.from(msg.body.buffer, msg.body.byteOffset, msg.body.byteLength)
      : msg.body;
    finish(null, resp, body);
    return;
  }
  if (msg.type === 'call') {
    const { callId, payload, callTimeoutMs = 15000 } = msg;
    const reqHandlers = handlers.get(EVENT_NAMES.request) || [];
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
        if (result !== undefined && result !== null) {
          parentPort.postMessage({ type: 'call-res', callId, result });
          return;
        }
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    parentPort.postMessage({ type: 'call-res', callId, err: lastErr.message || String(lastErr) });
  }
});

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
  setInterval: safeSetInterval,
  clearInterval: safeClearInterval,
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
  const fn = vm.runInContext(`(function(){"use strict";\n${scriptRecord.code || ''}\n})`, ctx, {
    filename: `${scriptRecord.name || 'lx-script'}.js`,
    timeout: 5000,
  });
  const returned = fn();
  if (returned && typeof returned.then === 'function') {
    returned.then(undefined, (err) => {
      if (!inited) {
        parentPort.postMessage({
          type: 'error',
          err: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }
} catch (err) {
  parentPort.postMessage({
    type: 'error',
    err: err instanceof Error ? err.message : String(err),
  });
}
