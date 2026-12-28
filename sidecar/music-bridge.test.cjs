'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yoyo-bridge-test-'));
process.argv = [process.execPath, __filename, '--data-dir', tmpDir];

const bridge = require('./music-bridge.cjs');
const { createBodianApi } = require('./node_modules/bodian-music-api');

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('QQ: extractQqSessionToken reads body cookie, nested data.cookie, and Set-Cookie headers', () => {
  assert.equal(
    bridge.extractQqSessionToken({ json: { code: 803, cookie: 'qqmusic_session=abc123def456' } }),
    'abc123def456'
  );
  assert.equal(
    bridge.extractQqSessionToken({ json: { data: { cookie: 'foo=1; qqmusic_session=nested_tok; bar=2' } } }),
    'nested_tok'
  );
  assert.equal(
    bridge.extractQqSessionToken({
      json: { code: 803 },
      headers: { 'set-cookie': ['qqmusic_session=hdr_tok; HttpOnly; Max-Age=86400; SameSite=Lax'] },
    }),
    'hdr_tok'
  );
  assert.equal(bridge.extractQqSessionToken({ json: { code: 801 } }), '');
});

test('QQ: parseQqLoginStatus matches @yakult-green-tea/qq-music-api /login/status shape', () => {
  const loggedOut = bridge.parseQqLoginStatus({ code: 200, data: {} });
  assert.deepEqual(loggedOut, { loggedIn: false, user: null });

  const loggedIn = bridge.parseQqLoginStatus({
    code: 200,
    data: {
      profile: {
        musicid: '12345678',
        str_musicid: '12345678',
        nickname: '测试QQ用户',
        avatarUrl: 'https://example.com/a.jpg',
        info: { nick: '真实昵称', headurl: 'https://example.com/real.jpg' },
      },
    },
  });
  assert.deepEqual(loggedIn, {
    loggedIn: true,
    user: {
      id: '12345678',
      nickname: '真实昵称',
      avatarUrl: 'https://example.com/real.jpg',
    },
  });
});

test('QQ: real @yakult-green-tea/qq-music-api package starts with encrypted session persistence and checks /login/status', async () => {
  const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yoyo-qq-e2e-'));
  const child = spawn(process.execPath, [path.join(__dirname, 'music-bridge.cjs'), '--port', '0', '--data-dir', isolatedDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const bridgePort = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('bridge startup timeout')), 10000);
      let buf = '';
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const m = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(buf);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`bridge exited early with code ${code}`));
      });
    });

    const getJson = (p, method = 'GET', body = null) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: bridgePort,
            path: p,
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
          },
          (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
              resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
            });
          }
        );
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
      });

    const st1 = await getJson('/online/qq/status');
    assert.equal(st1.status, 200);
    assert.deepEqual(st1.json, { loggedIn: false, user: null });

    // Seed a persisted unknown token to force @yakult-green-tea/qq-music-api startup with
    // QQ_AUTH_SESSION_PATH + QQ_SESSION_SECRET, verify x-qq-session check and dead-token cleanup.
    const sessionFile = path.join(isolatedDir, 'sessions', 'qq-session.json');
    fs.writeFileSync(sessionFile, JSON.stringify({ token: 'dead-token-123', secret: 'a'.repeat(64) }));

    child.kill();
    await new Promise((r) => child.once('exit', r));

    const child2 = spawn(process.execPath, [path.join(__dirname, 'music-bridge.cjs'), '--port', '0', '--data-dir', isolatedDir], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      const port2 = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('bridge2 startup timeout')), 10000);
        let buf = '';
        child2.stdout.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const m = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(buf);
          if (m) {
            clearTimeout(timer);
            resolve(Number(m[1]));
          }
        });
      });

      const st2 = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port2}/online/qq/status`, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
        }).on('error', reject);
      });
      assert.equal(st2.status, 200);
      assert.deepEqual(st2.json, { loggedIn: false, user: null });

      const afterState = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      assert.equal(afterState.token, '');
      assert.equal(afterState.secret.length, 64);
    } finally {
      child2.kill();
    }
  } finally {
    child.kill();
    fs.rmSync(isolatedDir, { recursive: true, force: true });
  }
});

test('Bodian: formatBodianLyrics reads mainText/wordByWordText and bodian-music-api enforces limit <= 100', async () => {
  assert.equal(
    bridge.formatBodianLyrics({ mainText: '[00:01.00]你好', wordByWordText: '[00:01.00]<0,500>你好' }),
    '[00:01.00]你好'
  );
  assert.equal(
    bridge.formatBodianLyrics({ mainText: '', wordByWordText: '[00:01.00]<0,500>你好' }),
    '[00:01.00]<0,500>你好'
  );

  let revision = 0;
  let stored = null;
  const sessions = {
    get revision() { return revision; },
    get: () => stored,
    set: (next) => { stored = next; revision += 1; },
    clear: () => { stored = null; revision += 1; },
  };
  const api = createBodianApi({
    deviceId: '0123456789abcdef0123456789abcdef',
    sessions,
    requestFactory() { throw new Error('unexpected network call'); },
  });
  sessions.set({ uid: '10001', token: 'tok', user: { id: '10001', nickname: '波点测试', avatarUrl: '' } });
  assert.equal(revision, 1);
  const badLimit = await api.request('playlist_tracks', { id: '12345', source: 5, limit: 200, offset: 0 });
  assert.equal(badLimit.ok, false);
  assert.match(badLimit.error.message, /pagination/i);
  const st = await api.request('login_status');
  assert.equal(st.ok, true);
  assert.deepEqual(st.data, { id: '10001', nickname: '波点测试', avatarUrl: '' });
});

test('Kugou: ensureKugouDeviceCookies generates and persists valid device identifiers including numeric MID', () => {
  bridge.ensureKugouDeviceCookies();
  const saved = JSON.parse(fs.readFileSync(path.join(tmpDir, 'sessions', 'kugou.json'), 'utf8'));
  assert.match(saved.KUGOU_API_GUID, /^[a-f0-9]{32}$/);
  assert.match(saved.KUGOU_API_MID, /^\d+$/);
  assert.notEqual(saved.KUGOU_API_MID, 'undefined');
  assert.ok(saved.KUGOU_API_DEV);
  assert.equal(saved.KUGOU_API_PLATFORM, 'lite');
});

test('NetEase: cleanNeteaseCookie strips Set-Cookie attributes and preserves values containing =', () => {
  const fromArray = bridge.cleanNeteaseCookie([
    'MUSIC_U=abc==; Max-Age=1296000; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Path=/; HTTPOnly',
    '__csrf=xyz789; Max-Age=1296000; Path=/; SameSite=Lax',
  ]);
  assert.equal(fromArray, 'MUSIC_U=abc==; __csrf=xyz789');

  const fromJoinedString = bridge.cleanNeteaseCookie(
    'MUSIC_U=abc==; Max-Age=1296000; Path=/; HTTPOnly;__csrf=xyz789; Domain=.163.com; Path=/'
  );
  assert.equal(fromJoinedString, 'MUSIC_U=abc==; __csrf=xyz789');
});

test('VIP metadata: parseQqVipStatus and track normalizers expose vip/paid flags accurately', () => {
  assert.deepEqual(bridge.parseQqVipStatus({ data: { isVip: true, vipLevel: 'super' } }), { isVip: true, vipLabel: 'SVIP' });
  assert.deepEqual(bridge.parseQqVipStatus({ data: { isVip: true, vipLevel: 'green' } }), { isVip: true, vipLabel: 'VIP' });
  assert.deepEqual(bridge.parseQqVipStatus({ data: { isVip: false, vipLevel: 'free' } }), { isVip: false, vipLabel: '' });
  assert.deepEqual(bridge.parseQqVipStatus({}), { isVip: null, vipLabel: '' });

  const qqVip = bridge.normalizeQqTrack({ mid: 'm1', title: '晴天', pay: { pay_play: 1 } });
  const qqFree = bridge.normalizeQqTrack({ mid: 'm2', title: '免费歌', pay: { pay_play: 0 } });
  assert.equal(qqVip.vip, true);
  assert.equal(qqFree.vip, false);

  const wyVip = bridge.normalizeNeteaseTrack({ id: 1, name: 'VIP曲', fee: 1 });
  const wyPaid = bridge.normalizeNeteaseTrack({ id: 2, name: '数字专辑', fee: 4 });
  const wyFree = bridge.normalizeNeteaseTrack({ id: 3, name: '免费曲', fee: 8 });
  assert.equal(wyVip.vip, true);
  assert.equal(wyVip.paid, false);
  assert.equal(wyPaid.vip, false);
  assert.equal(wyPaid.paid, true);
  assert.equal(wyFree.vip, false);
  assert.equal(wyFree.paid, false);

  const kgVip = bridge.normalizeKugouTrack({ FileHash: 'abc', SongName: '酷狗VIP', privilege: 10 });
  const kgFree = bridge.normalizeKugouTrack({ FileHash: 'def', SongName: '酷狗免费', privilege: 0 });
  assert.equal(kgVip.vip, true);
  assert.equal(kgFree.vip, false);
});

test('QQ: buildQqQualityChain supports flac fallback chain', () => {
  assert.deepEqual(bridge.buildQqQualityChain('flac24bit'), ['flac', '320', '128']);
  assert.deepEqual(bridge.buildQqQualityChain('flac'), ['flac', '320', '128']);
  assert.deepEqual(bridge.buildQqQualityChain('320k'), ['320', '128']);
  assert.deepEqual(bridge.buildQqQualityChain('128k'), ['128']);
  assert.deepEqual(bridge.buildQqQualityChain(''), ['flac', '320', '128']);
  assert.deepEqual(bridge.buildQqQualityChain(undefined), ['flac', '320', '128']);
});

test('QQ: parseQqQrCheckResponse classifies hints, cooldowns, and channels accurately', () => {
  assert.equal(bridge.parseQqQrCheckResponse({ json: { code: 803 } }).status, 'confirmed');
  assert.equal(bridge.parseQqQrCheckResponse({ json: { code: 802 } }).status, 'scanned');
  assert.equal(bridge.parseQqQrCheckResponse({ json: { code: 800 } }).status, 'expired');

  const rateLimited = bridge.parseQqQrCheckResponse({
    json: { code: 800, retryAfterMs: 15000, failureHint: { key: 'login.rate-limited', message: 'too fast' } },
  });
  assert.equal(rateLimited.status, 'failed');
  assert.equal(rateLimited.reason, 'rate-limited');
  assert.equal(rateLimited.retryAfterMs, 15000);

  const wrongAppQq = bridge.parseQqQrCheckResponse(
    { json: { code: 800, failureHint: { key: 'login.wrong-scan-app' } } },
    'qq'
  );
  assert.equal(wrongAppQq.status, 'failed');
  assert.equal(wrongAppQq.reason, 'wrong-scan-app');

  const wrongAppUnified = bridge.parseQqQrCheckResponse(
    { json: { code: 800, failureHint: { key: 'login.wrong-scan-app' } } },
    'qqmusic'
  );
  assert.equal(wrongAppUnified.status, 'expired');

  const banned = bridge.parseQqQrCheckResponse({
    json: { code: 800, failureHint: { key: 'login.account-banned' } },
  });
  assert.equal(banned.status, 'failed');
  assert.equal(banned.reason, 'account-banned');

  const deviceLimit = bridge.parseQqQrCheckResponse({
    json: { code: 800, failureHint: { key: 'login.device-limit' } },
  });
  assert.equal(deviceLimit.status, 'failed');
  assert.equal(deviceLimit.reason, 'device-limit');

  const retryLater = bridge.parseQqQrCheckResponse({
    json: { code: 800, upstreamCode: 2001, retryAfterMs: 5000 },
  });
  assert.equal(retryLater.status, 'failed');
  assert.equal(retryLater.reason, 'retry-later');
  assert.equal(retryLater.retryAfterMs, 5000);
});

test('status cache: caches loggedIn within TTL, does not cache loggedOut, falls back on transient error, and clears cleanly', async () => {
  const provider = 'test-cache-provider';
  bridge.clearProviderStatusCache(provider);
  let calls = 0;

  const first = await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: true,
    ttlMs: 1000,
    fetchStatus: async () => {
      calls += 1;
      return { loggedIn: true, user: { id: 'u1', nickname: 'Tester' } };
    },
  });
  assert.equal(first.loggedIn, true);
  assert.equal(calls, 1);

  const cached = await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: true,
    ttlMs: 1000,
    fetchStatus: async () => {
      calls += 1;
      return { loggedIn: true, user: { id: 'u2', nickname: 'ShouldNotRun' } };
    },
  });
  assert.equal(cached.user.id, 'u1');
  assert.equal(calls, 1);

  const staleFallback = await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: true,
    ttlMs: 0,
    fetchStatus: async () => {
      calls += 1;
      throw new Error('upstream timeout');
    },
  });
  assert.equal(staleFallback.loggedIn, true);
  assert.equal(staleFallback.user.id, 'u1');
  assert.equal(calls, 2);

  const loggedOut = await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: true,
    ttlMs: 0,
    fetchStatus: async () => {
      calls += 1;
      return { loggedIn: false, user: null };
    },
  });
  assert.equal(loggedOut.loggedIn, false);
  assert.equal(calls, 3);

  await assert.rejects(
    () =>
      bridge.resolveProviderStatusWithCache(provider, {
        hasCredential: true,
        ttlMs: 0,
        fetchStatus: async () => {
          throw new Error('still down');
        },
      }),
    /still down/
  );

  await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: true,
    ttlMs: 60_000,
    fetchStatus: async () => {
      calls += 1;
      return { loggedIn: true, user: { id: 'u3', nickname: 'Fresh' } };
    },
  });
  assert.equal(calls, 4);

  bridge.clearProviderStatusCache(provider);
  const afterClear = await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: true,
    ttlMs: 60_000,
    fetchStatus: async () => {
      calls += 1;
      return { loggedIn: true, user: { id: 'u4', nickname: 'AfterClear' } };
    },
  });
  assert.equal(afterClear.user.id, 'u4');
  assert.equal(calls, 5);

  const noCred = await bridge.resolveProviderStatusWithCache(provider, {
    hasCredential: false,
    ttlMs: 60_000,
    fetchStatus: async () => {
      calls += 1;
      return { loggedIn: true, user: { id: 'u5' } };
    },
  });
  assert.deepEqual(noCred, { loggedIn: false, user: null });
  assert.equal(calls, 5);
});

test('Kugou: kugouCookieObject returns clean key/value object without empty entries', () => {
  assert.deepEqual(
    bridge.kugouCookieObject({
      KUGOU_API_GUID: 'abc',
      token: 'tok123',
      userid: 42,
      empty: '',
      nil: null,
      undef: undefined,
    }),
    {
      KUGOU_API_GUID: 'abc',
      token: 'tok123',
      userid: '42',
    }
  );
  assert.deepEqual(bridge.kugouCookieObject(null), {});
});

test('bridge: formatBridgeError formats Error and non-Error upstream rejections cleanly', () => {
  assert.equal(bridge.formatBridgeError(new Error('boom')), 'boom');
  assert.equal(
    bridge.formatBridgeError({ status: 502, body: { status: 0, error_code: 20010 } }),
    '上游接口返回错误 (code 20010)'
  );
  assert.equal(
    bridge.formatBridgeError({ status: 502, body: { error_code: 20018, error_msg: 'token expired' } }),
    'token expired (code 20018)'
  );
  assert.equal(bridge.formatBridgeError({ status: 502, reason: 'bad' }), '{"status":502,"reason":"bad"}');
  assert.notEqual(bridge.formatBridgeError({}), '[object Object]');
});
