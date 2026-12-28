'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const zlib = require('node:zlib');
const {
  createLxManager,
  normalizeQuality,
  buildQualityChain,
  buildMusicInfo,
  buildLxSearchUrl,
  loadScriptIntoSandbox,
  matchFallbackCandidate,
  decompressBody,
  encodeFormData,
} = require('./lxmusic.cjs');

function makeManager(verifyUrl = async () => true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yoyo-lx-test-'));
  const readJsonFile = (p, fallback) => {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
  };
  const writeJsonFile = (p, data) => fs.writeFileSync(p, JSON.stringify(data));
  const makeTrackId = (src, key) => `${src}_${key}`;
  const mgr = createLxManager({ sessionsDir: dir, readJsonFile, writeJsonFile, makeTrackId, verifyUrl });
  return { mgr, dir };
}

test('normalizeQuality and buildQualityChain intersect song & script qualities and downgrade', () => {
  assert.equal(normalizeQuality('24bit'), 'flac24bit');
  assert.equal(normalizeQuality('hires'), 'flac24bit');
  assert.equal(normalizeQuality('master'), 'flac24bit');
  assert.equal(normalizeQuality('flac'), 'flac');

  // Song only has 128k & 320k; script supports all 4 -> skip flac24bit & flac directly
  assert.deepEqual(
    buildQualityChain(['128k', '320k', 'flac', 'flac24bit'], ['128k', '320k'], 'flac24bit'),
    ['320k', '128k'],
  );

  // Song qualities unknown -> full downward chain from preferred
  assert.deepEqual(
    buildQualityChain(['128k', '320k', 'flac', 'flac24bit'], [], 'flac24bit'),
    ['flac24bit', 'flac', '320k', '128k'],
  );

  // Script declared aliases (24bit) still normalize cleanly
  assert.deepEqual(
    buildQualityChain(['128k', '320k', 'flac', '24bit'], [], 'flac24bit'),
    ['flac24bit', 'flac', '320k', '128k'],
  );
});

test('buildMusicInfo picks per-quality hash for Kugou and populates meta._qualitys', () => {
  const infoFlac = buildMusicInfo(
    {
      platform: 'kg',
      nativeId: 'hash128',
      title: '晴天',
      artist: '周杰伦',
      duration: 269,
      qualities: ['128k', '320k', 'flac'],
      hashes: { '128k': 'hash128', '320k': 'hash320', flac: 'hashflac' },
    },
    'flac',
  );
  assert.equal(infoFlac.hash, 'hashflac');
  assert.equal(infoFlac.songmid, 'hashflac');
  assert.equal(infoFlac.meta._qualitys.flac.hash, 'hashflac');
  assert.equal(infoFlac.types.length, 3);
});

test('LX audio resolution downgrades quality, deduplicates concurrent calls, and rejects unplayable URLs', async () => {
  const calls = [];
  const { mgr, dir } = makeManager(async (url) => {
    if (url.includes('dead')) throw new Error('HTTP 403');
    return true;
  });
  try {
    const script = `
      /*! @name TestSource @version 1.0.0 */
      let count = 0;
      lx.on(lx.EVENT_NAMES.request, async ({ source, action, info }) => {
        if (action === 'lyric') return { lyric: '[00:00.00]测试歌词', tlyric: '[00:00.00]test' };
        if (action === 'pic') return 'https://93.184.216.34/cover.jpg';
        if (info.type === '24bit') return 'https://93.184.216.34/dead-24bit.flac';
        if (info.type === 'flac') throw new Error('无损不可用');
        count += 1;
        return 'https://93.184.216.34/ok-' + info.type + '-' + count + '.mp3';
      });
      lx.send(lx.EVENT_NAMES.inited, {
        sources: {
          tx: { name: 'QQ', type: 'music', actions: ['musicUrl', 'lyric', 'pic'], qualitys: ['128k', '320k', 'flac', '24bit'] }
        }
      });
    `;
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: script, fileName: 'test.js' });

    const reqBody = { platform: 'tx', nativeId: '001', title: '我落泪情绪零碎', artist: '周杰伦', quality: 'flac24bit' };
    // Two concurrent calls should deduplicate into a single script invocation
    const [r1, r2] = await Promise.all([
      mgr.handleLx('/audio', 'POST', new URLSearchParams(), reqBody),
      mgr.handleLx('/audio', 'POST', new URLSearchParams(), reqBody),
    ]);
    assert.equal(r1.quality, '320k');
    assert.equal(r1.url, 'https://93.184.216.34/ok-320k-1.mp3');
    assert.deepEqual(r2, r1);

    // Lyric & pic actions
    const lrc = await mgr.handleLx('/lyric', 'POST', new URLSearchParams(), reqBody);
    assert.equal(lrc.lyrics, '[00:00.00]测试歌词');
    assert.equal(lrc.tlyric, '[00:00.00]test');

    const pic = await mgr.handleLx('/pic', 'POST', new URLSearchParams(), reqBody);
    assert.equal(pic.url, 'https://93.184.216.34/cover.jpg');
  } finally {
    mgr.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LX audio resolution falls back to backup imported script when active script fails', async () => {
  const { mgr, dir } = makeManager(async () => true);
  try {
    const backupScript = `
      /*!
       * @name BackupSource
       * @version 1.0.0
       */
      lx.on(lx.EVENT_NAMES.request, async () => 'https://93.184.216.34/from-backup.mp3');
      lx.send(lx.EVENT_NAMES.inited, {
        sources: { tx: { name: 'QQ', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] } }
      });
    `;
    const brokenPrimary = `
      /*!
       * @name BrokenPrimary
       * @version 1.0.0
       */
      lx.on(lx.EVENT_NAMES.request, async () => { throw new Error('主源限流'); });
      lx.send(lx.EVENT_NAMES.inited, {
        sources: { tx: { name: 'QQ', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] } }
      });
    `;
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: backupScript, fileName: 'backup.js' });
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: brokenPrimary, fileName: 'primary.js' });

    const res = await mgr.handleLx('/audio', 'POST', new URLSearchParams(), {
      platform: 'tx',
      nativeId: '002',
      quality: '320k',
    });
    assert.equal(res.url, 'https://93.184.216.34/from-backup.mp3');
    assert.equal(res.backupScript, 'BackupSource');
  } finally {
    mgr.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Real lx-merged-full.js initializes cleanly in sandbox with all 5 platforms when present', async () => {
  const realPath = 'C:\\Users\\demon\\Desktop\\lx-merged-full.js';
  if (!fs.existsSync(realPath)) return;
  const code = fs.readFileSync(realPath, 'utf8');
  const loaded = await loadScriptIntoSandbox({ id: 'real', name: 'lx-merged-full', code }, 8000);
  try {
    for (const plat of ['wy', 'tx', 'kg', 'kw', 'mg']) {
      assert.ok(loaded.sources[plat], `expected platform ${plat} to be registered`);
    }
  } finally {
    loaded.dispose();
  }
});

test('decompressBody handles gzip, deflate, br and falls back on malformed input', () => {
  const sample = Buffer.from('{"ok":true,"msg":"洛雪对齐"}', 'utf8');
  assert.deepEqual(decompressBody(zlib.gzipSync(sample), 'gzip'), sample);
  assert.deepEqual(decompressBody(zlib.deflateSync(sample), 'deflate'), sample);
  assert.deepEqual(decompressBody(zlib.brotliCompressSync(sample), 'br'), sample);
  const bad = Buffer.from('not-gzip');
  assert.deepEqual(decompressBody(bad, 'gzip'), bad);
});

test('encodeFormData produces valid multipart boundary and fields', () => {
  const { body, contentType } = encodeFormData({ foo: 'bar', bin: Buffer.from('123') });
  assert.match(contentType, /^multipart\/form-data; boundary=/);
  const text = body.toString('utf8');
  assert.ok(text.includes('name="foo"\r\n\r\nbar'));
  assert.ok(text.includes('name="bin"\r\n\r\n123'));
});

test('matchFallbackCandidate strips subtitles and applies album bonus', () => {
  const best = matchFallbackCandidate(
    [
      { title: '七里香', artist: '周杰伦', album: '别的专辑', duration: 299 },
      { title: '七里香 (Live)', artist: '周杰伦', album: '七里香', duration: 299 },
      { title: '七里香 (电影主题曲)', artist: '周杰伦', album: '七里香', duration: 299 },
    ],
    { title: '七里香', artist: '周杰伦', album: '七里香', duration: 299 },
  );
  assert.ok(best);
  // Exact title + artist (105) vs subtitle-stripped + artist + album bonus (105)
  assert.ok(best._matchScore >= 105);
  assert.equal(best.title.includes('Live'), false);
});

test('worker thread captures updateAlert and returns lxlyric', async () => {
  const { mgr, dir } = makeManager(async () => true);
  try {
    const script = `
      /*!
       * @name AlertSource
       * @version 2.1.0
       */
      lx.on(lx.EVENT_NAMES.request, async ({ action }) => {
        if (action === 'lyric') {
          return {
            lyric: '[00:00.00]普通歌词',
            tlyric: '[00:00.00]翻译',
            lxlyric: '[00:00.00]<0,200>普<200,200>通',
          };
        }
        return 'https://93.184.216.34/ok.mp3';
      });
      lx.send(lx.EVENT_NAMES.updateAlert, { log: '请更新到最新版', updateUrl: 'https://example.com' });
      lx.send(lx.EVENT_NAMES.inited, {
        sources: { wy: { name: 'WY', type: 'music', actions: ['musicUrl', 'lyric'], qualitys: ['128k', '320k'] } }
      });
    `;
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: script, fileName: 'alert.js' });
    const status = await mgr.handleLx('/status', 'GET', new URLSearchParams(), {});
    assert.deepEqual(status.updateAlert, { log: '请更新到最新版', updateUrl: 'https://example.com' });

    const lrc = await mgr.handleLx('/lyric', 'POST', new URLSearchParams(), { platform: 'wy', nativeId: '1' });
    assert.equal(lrc.lxlyric, '[00:00.00]<0,200>普<200,200>通');
    assert.equal(lrc.lyrics, '[00:00.00]普通歌词');
  } finally {
    mgr.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup script fallback caps quality attempts to at most 2 per platform', async () => {
  const { mgr, dir } = makeManager(async () => true);
  try {
    const backupScript = `
      /*!
       * @name CappedBackup
       * @version 1.0.0
       */
      lx.on(lx.EVENT_NAMES.request, async ({ info }) => {
        // Chain for preferred=flac is ['flac', '320k', '128k']; returning OK only on 128k proves cap=2 stops before it.
        if (info.type === '128k') return 'https://93.184.216.34/should-not-try-128k.mp3';
        throw new Error('no-' + info.type);
      });
      lx.send(lx.EVENT_NAMES.inited, {
        sources: { tx: { name: 'QQ', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac', 'flac24bit'] } }
      });
    `;
    const brokenPrimary = `
      /*!
       * @name BrokenPrimary2
       * @version 1.0.0
       */
      lx.on(lx.EVENT_NAMES.request, async () => { throw new Error('primary-fail'); });
      lx.send(lx.EVENT_NAMES.inited, {
        sources: { tx: { name: 'QQ', type: 'music', actions: ['musicUrl'], qualitys: ['flac'] } }
      });
    `;
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: backupScript, fileName: 'backup.js' });
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: brokenPrimary, fileName: 'primary.js' });

    await assert.rejects(
      () => mgr.handleLx('/audio', 'POST', new URLSearchParams(), {
        platform: 'tx',
        nativeId: '003',
        quality: 'flac',
      }),
      /primary-fail/,
    );
  } finally {
    mgr.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildLxSearchUrl computes platform pagination parameters', () => {
  assert.match(buildLxSearchUrl('wy', '晴天', 30, 1), /limit=30&offset=0/);
  assert.match(buildLxSearchUrl('wy', '晴天', 30, 2), /limit=30&offset=30/);
  assert.match(buildLxSearchUrl('kg', '晴天', 30, 3), /page=3&pagesize=30/);
  assert.match(buildLxSearchUrl('tx', '晴天', 30, 2), /p=2&n=30/);
  assert.match(buildLxSearchUrl('kw', '晴天', 30, 1), /pn=0&rn=30/);
  assert.match(buildLxSearchUrl('kw', '晴天', 30, 2), /pn=1&rn=30/);
  assert.match(buildLxSearchUrl('mg', '晴天', 30, 4), /pageNo=4&pageSize=30/);
  assert.match(buildLxSearchUrl('wy', '晴天', 30, 0), /offset=0/);
});

test('handleLx /audio-status reports live resolving progress and clears when finished', async () => {
  const { mgr, dir } = makeManager(async () => true);
  try {
    const slowScript = `
      /*!
       * @name SlowSource
       * @version 1.0.0
       */
      lx.on(lx.EVENT_NAMES.request, async () => {
        await new Promise((r) => setTimeout(r, 120));
        return 'https://93.184.216.34/slow-ok.mp3';
      });
      lx.send(lx.EVENT_NAMES.inited, {
        sources: { tx: { name: 'QQ', type: 'music', actions: ['musicUrl'], qualitys: ['320k'] } }
      });
    `;
    await mgr.handleLx('/scripts/import', 'POST', new URLSearchParams(), { code: slowScript, fileName: 'slow.js' });

    const req = mgr.handleLx('/audio', 'POST', new URLSearchParams(), {
      trackId: 'test_1',
      platform: 'tx',
      nativeId: '009',
      quality: '320k',
    });
    await new Promise((r) => setTimeout(r, 30));
    const mid = await mgr.handleLx('/audio-status', 'GET', new URLSearchParams('trackId=test_1'), {});
    assert.equal(mid.resolving, true);
    assert.match(mid.status, /QQ/);
    assert.match(mid.status, /320k/);

    const res = await req;
    assert.equal(res.url, 'https://93.184.216.34/slow-ok.mp3');

    const after = await mgr.handleLx('/audio-status', 'GET', new URLSearchParams('trackId=test_1'), {});
    assert.equal(after.resolving, false);
    assert.equal(after.status, '');
  } finally {
    mgr.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
