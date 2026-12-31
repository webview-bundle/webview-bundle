import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type ServerType, serve } from '@hono/node-server';
import getPort from 'get-port';
import { Hono } from 'hono';
import {
  afterAll,
  afterEach,
  assertType,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import {
  BundleBuilder,
  BundleProtocol,
  type ErrorCode,
  type HttpResponse,
  isWebviewBundleError,
  ProxyProtocol,
  Source,
  type SourceOptions,
  type UriBundleResolver,
  writeBundleIntoBuffer,
} from '../dist/index.js';
import { errorCode } from './errors.js';

describe('bundle protocol', () => {
  let tmpdir: string;
  let builtinDir: string;
  let remoteDir: string;

  beforeEach(async () => {
    tmpdir = path.join(os.tmpdir(), 'webview-bundle-node-protocol', randomBytes(8).toString('hex'));
    builtinDir = path.join(tmpdir, 'builtin');
    remoteDir = path.join(tmpdir, 'remote');
    await fs.mkdir(builtinDir, { recursive: true });
    await fs.mkdir(remoteDir, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpdir, { recursive: true });
    } catch {}
  });

  // Writes a remote bundle and activates it as the current version.
  async function install(source: Source, name: string, builder: BundleBuilder) {
    const filepath = source.getRemoteBundleFilepath(name, '1.0.0');
    await fs.mkdir(path.dirname(filepath), { recursive: true });
    await fs.writeFile(filepath, Buffer.from(writeBundleIntoBuffer(builder.build())));
    await source.stageRemoteBundle(name, { version: '1.0.0' });
    await source.updateRemoteVersion(name, '1.0.0');
  }

  async function makeSource(options?: SourceOptions) {
    const source = new Source({ builtinDir, remoteDir, options });
    const builder = new BundleBuilder();
    builder.insertEntry('/index.html', Buffer.from('<h1>index</h1>', 'utf8'));
    builder.insertEntry('/about.html', Buffer.from('<h1>about</h1>', 'utf8'));
    builder.insertEntry('/about/index.html', Buffer.from('<h1>about dir</h1>', 'utf8'));
    await install(source, 'app', builder);
    return source;
  }

  // Flips the entry's stored 4-byte checksum on disk, leaving its compressed bytes intact:
  // a read that verifies the checksum fails, a read that does not still returns the
  // original bytes.
  async function corruptChecksum(source: Source, entryPath: string) {
    const filepath = await source.resolveFilepath('app');
    const descriptor = await source.fetchDescriptor('app');
    const entry = descriptor.index().getEntry(entryPath);
    if (entry == null) {
      throw new Error(`no such entry: ${entryPath}`);
    }
    const dataOffset = Number(descriptor.header().indexEndOffset());
    const raw = await fs.readFile(filepath);
    const offset = dataOffset + entry.offset + entry.len;
    raw[offset] = raw[offset]! ^ 0xff;
    await fs.writeFile(filepath, raw);
  }

  // Checked by `tsc --noEmit`; a no-op at runtime.
  it('takes bundleResolver as a discriminated union', () => {
    assertType<UriBundleResolver>({ type: 'hostname', segment: 'strip_suffix' });
    assertType<UriBundleResolver>({ type: 'hostname', segment: 1 });
    assertType<UriBundleResolver>({ type: 'hostname', allowWvbSuffixOnly: true });
    assertType<UriBundleResolver>({ type: 'pathname', segmentIndex: 0 });
    // @ts-expect-error `hostname` and `pathname` are the only variants.
    assertType<UriBundleResolver>({ type: 'query' });
  });

  it('resolves the bundle from the first hostname segment by default', async () => {
    const protocol = new BundleProtocol(await makeSource());
    const resp = await protocol.handle('get', 'wvb://app.wvb/index.html');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>index</h1>');
  });

  // What `bundleProtocol()` in @wvb/electron passes when its config sets neither resolver.
  it('falls back to the defaults when the options fields are unset', async () => {
    const protocol = new BundleProtocol(await makeSource(), {
      bundleResolver: undefined,
      pathResolver: undefined,
    });
    const resp = await protocol.handle('get', 'wvb://app.wvb/about');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>about dir</h1>');
  });

  it('resolves the bundle from a path segment', async () => {
    // The path is resolved independently of the bundle name, so the segment naming the
    // bundle stays in the path and entries are looked up with it.
    const source = new Source({ builtinDir, remoteDir });
    const builder = new BundleBuilder();
    builder.insertEntry('/app/index.html', Buffer.from('<h1>by path</h1>', 'utf8'));
    await install(source, 'app', builder);

    const protocol = new BundleProtocol(source, { bundleResolver: { type: 'pathname' } });
    const resp = await protocol.handle('get', 'wvb://cdn.example.com/app/index.html');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>by path</h1>');

    // segmentIndex selects which segment names the bundle: 1 is "index.html" here.
    const second = new BundleProtocol(source, {
      bundleResolver: { type: 'pathname', segmentIndex: 1 },
    });
    await expect(second.handle('get', 'wvb://cdn.example.com/app/index.html')).rejects.toThrow(
      /bundle not found/
    );
  });

  it('resolves the bundle from the full hostname', async () => {
    const source = new Source({ builtinDir, remoteDir });
    const builder = new BundleBuilder();
    builder.insertEntry('/index.html', Buffer.from('<h1>full</h1>', 'utf8'));
    await install(source, 'app.wvb', builder);

    const protocol = new BundleProtocol(source, {
      bundleResolver: { type: 'hostname', segment: 'full' },
    });
    const resp = await protocol.handle('get', 'wvb://app.wvb/index.html');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>full</h1>');
  });

  it('resolves the nth hostname segment', async () => {
    const protocol = new BundleProtocol(await makeSource(), {
      bundleResolver: { type: 'hostname', segment: 1 },
    });
    const resp = await protocol.handle('get', 'wvb://cdn.app.wvb/index.html');
    expect(resp.status).toBe(200);
  });

  it('rejects hosts without the `.wvb` suffix when allowWvbSuffixOnly is set', async () => {
    const protocol = new BundleProtocol(await makeSource(), {
      bundleResolver: { type: 'hostname', allowWvbSuffixOnly: true },
    });
    expect(await protocol.handle('get', 'wvb://app.wvb/index.html')).toMatchObject({ status: 200 });
    await expect(protocol.handle('get', 'wvb://app.example.com/index.html')).rejects.toThrow(
      /bundle not found/
    );
  });

  it.each([
    ['directory_index', '<h1>about dir</h1>'],
    ['html_extension', '<h1>about</h1>'],
  ] as const)('resolves an extensionless path with %s', async (pathResolver, body) => {
    const protocol = new BundleProtocol(await makeSource(), { pathResolver });
    const resp = await protocol.handle('get', 'wvb://app.wvb/about');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe(body);
  });

  it('serves the path as-is with the exact path resolver', async () => {
    const protocol = new BundleProtocol(await makeSource(), { pathResolver: 'exact' });
    expect(await protocol.handle('get', 'wvb://app.wvb/about.html')).toMatchObject({ status: 200 });
    // No `/` -> `/index.html` rewrite.
    expect(await protocol.handle('get', 'wvb://app.wvb/')).toMatchObject({ status: 404 });
  });

  it('fails a corrupted entry with a checksum mismatch by default', async () => {
    const source = await makeSource();
    await corruptChecksum(source, '/index.html');

    const protocol = new BundleProtocol(source);
    const error = await protocol.handle('get', 'wvb://app.wvb/index.html').catch(e => e);
    expect(isWebviewBundleError(error)).toBe(true);
    expect(errorCode(error)).toBe<ErrorCode>('core.checksum_mismatch');

    // Only the corrupted entry fails; the rest of the bundle is still served.
    expect(await protocol.handle('get', 'wvb://app.wvb/about.html')).toMatchObject({ status: 200 });
  });

  it("serves a corrupted entry when the source's data checksum verification is off", async () => {
    const source = await makeSource({ dataRead: { checksum: { verify: false } } });
    await corruptChecksum(source, '/index.html');

    const protocol = new BundleProtocol(source);
    const resp = await protocol.handle('get', 'wvb://app.wvb/index.html');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>index</h1>');
  });

  describe('range requests on media', () => {
    const MEDIA_LEN = 3_000_000;
    const MAX_PART_LEN = 1000 * 1024;
    const media = Buffer.alloc(MEDIA_LEN);
    for (let i = 0; i < MEDIA_LEN; i++) {
      media[i] = (i * 31) % 251;
    }

    // `/video.mp4` is stored as-is, `/video.lz4.mp4` compressed, with the same bytes.
    async function makeMediaSource() {
      const source = new Source({ builtinDir, remoteDir });
      const builder = new BundleBuilder();
      builder.insertEntry('/video.mp4', media, 'video/mp4', undefined, 'no');
      builder.insertEntry('/video.lz4.mp4', media, 'video/mp4', undefined, 'lz4');
      await install(source, 'app', builder);
      return source;
    }

    it('stores the media entry without compression', async () => {
      const descriptor = await (await makeMediaSource()).fetchDescriptor('app');
      const entry = descriptor.index().getEntry('/video.mp4');
      expect(entry?.compression).toBe('no');
      expect(entry?.len).toBe(MEDIA_LEN);
      expect(descriptor.index().getEntry('/video.lz4.mp4')?.compression).toBe('lz4');
    });

    it.each(['/video.mp4', '/video.lz4.mp4'])('serves a single range of %s', async entryPath => {
      const protocol = new BundleProtocol(await makeMediaSource());
      const resp = await protocol.handle('get', `wvb://app.wvb${entryPath}`, {
        Range: 'bytes=2000000-2000099',
      });
      expect(resp.status).toBe(206);
      expect(resp.headers['content-range']).toBe(`bytes 2000000-2000099/${MEDIA_LEN}`);
      expect(resp.headers['content-length']).toBe('100');
      expect(resp.chunk.equals(media.subarray(2_000_000, 2_000_100))).toBe(true);
    });

    it('serves suffix and open-ended ranges', async () => {
      const protocol = new BundleProtocol(await makeMediaSource());
      const suffix = await protocol.handle('get', 'wvb://app.wvb/video.mp4', {
        Range: 'bytes=-100',
      });
      expect(suffix.status).toBe(206);
      expect(suffix.chunk.equals(media.subarray(MEDIA_LEN - 100))).toBe(true);

      // An open-ended range is answered with the whole rest of the entry.
      const open = await protocol.handle('get', 'wvb://app.wvb/video.mp4', { Range: 'bytes=0-' });
      expect(open.status).toBe(206);
      expect(open.headers['content-range']).toBe(`bytes 0-${MEDIA_LEN - 1}/${MEDIA_LEN}`);
      expect((await open.bytes()).equals(media)).toBe(true);
    });

    it.each(['/video.mp4', '/video.lz4.mp4'])(
      'caps ranges of %s to maxRangeLength',
      async entryPath => {
        const protocol = new BundleProtocol(await makeMediaSource(), {
          maxRangeLength: MAX_PART_LEN,
        });
        for (const range of ['bytes=0-', `bytes=0-${MEDIA_LEN - 1}`]) {
          const resp = await protocol.handle('get', `wvb://app.wvb${entryPath}`, { Range: range });
          expect(resp.status).toBe(206);
          expect(resp.done).toBe(true);
          expect(resp.headers['content-range']).toBe(`bytes 0-${MAX_PART_LEN - 1}/${MEDIA_LEN}`);
          expect(resp.headers['content-length']).toBe(`${MAX_PART_LEN}`);
          expect(resp.chunk.equals(media.subarray(0, MAX_PART_LEN))).toBe(true);
        }

        // A body without a range is not limited.
        const full = await protocol.handle('get', `wvb://app.wvb${entryPath}`);
        expect((await full.bytes()).equals(media)).toBe(true);
      }
    );

    it('serves multiple ranges as multipart/byteranges', async () => {
      const protocol = new BundleProtocol(await makeMediaSource());
      const resp = await protocol.handle('get', 'wvb://app.wvb/video.mp4', {
        Range: 'bytes=0-9,2999990-2999999',
      });
      expect(resp.status).toBe(206);
      expect(resp.headers['content-type']).toMatch(/^multipart\/byteranges; boundary=/);
      const body = await resp.bytes();
      for (const [start, end] of [
        [0, 9],
        [2_999_990, 2_999_999],
      ] as const) {
        const part = Buffer.concat([
          Buffer.from(`content-range: bytes ${start}-${end}/${MEDIA_LEN}\r\n\r\n`),
          media.subarray(start, end + 1),
        ]);
        expect(body.includes(part)).toBe(true);
      }
      expect(body.length).toBe(Number(resp.headers['content-length']));
    });

    it('rejects an unsatisfiable range with 416', async () => {
      const protocol = new BundleProtocol(await makeMediaSource());
      const resp = await protocol.handle('get', 'wvb://app.wvb/video.mp4', {
        Range: `bytes=${MEDIA_LEN}-`,
      });
      expect(resp.status).toBe(416);
      expect(resp.headers['content-range']).toBe(`bytes */${MEDIA_LEN}`);
    });

    it('answers HEAD with a range without a body', async () => {
      const protocol = new BundleProtocol(await makeMediaSource());
      const resp = await protocol.handle('head', 'wvb://app.wvb/video.mp4', {
        Range: 'bytes=0-99',
      });
      expect(resp.status).toBe(206);
      expect(resp.headers['content-length']).toBe('100');
      expect(resp.chunk.length).toBe(0);
    });

    async function readAll(resp: HttpResponse): Promise<Buffer> {
      const parts = [resp.chunk];
      if (!resp.done) {
        for (let part = await resp.next(); part != null; part = await resp.next()) {
          expect(part.length).toBeGreaterThan(0);
          parts.push(part);
        }
      }
      return Buffer.concat(parts);
    }

    it.each(['/video.mp4', '/video.lz4.mp4'])('streams the whole of %s', async entryPath => {
      const protocol = new BundleProtocol(await makeMediaSource());
      const resp = await protocol.handle('get', `wvb://app.wvb${entryPath}`);
      expect(resp.status).toBe(200);
      expect(resp.headers['content-length']).toBe(`${MEDIA_LEN}`);
      expect(resp.done).toBe(false);
      expect(resp.chunk.length).toBeLessThan(MEDIA_LEN);
      expect((await readAll(resp)).equals(media)).toBe(true);
      expect(await resp.next()).toBeNull();

      const again = await protocol.handle('get', `wvb://app.wvb${entryPath}`);
      expect((await again.bytes()).equals(media)).toBe(true);
    });

    it.each(['/video.mp4', '/video.lz4.mp4'])(
      'streams an open-ended range of %s without capping it',
      async entryPath => {
        const protocol = new BundleProtocol(await makeMediaSource());
        const resp = await protocol.handle('get', `wvb://app.wvb${entryPath}`, {
          Range: 'bytes=1000-',
        });
        expect(resp.status).toBe(206);
        expect(resp.headers['content-range']).toBe(`bytes 1000-${MEDIA_LEN - 1}/${MEDIA_LEN}`);
        expect((await readAll(resp)).equals(media.subarray(1000))).toBe(true);
      }
    );

    it('sends a body that fits in one part in one chunk', async () => {
      // The size of a chunk the entries are packed in, which a part is rounded up to.
      const partSize = 64 * 1024;
      const protocol = new BundleProtocol(await makeMediaSource(), { partSize });
      const small = await protocol.handle('get', 'wvb://app.wvb/video.mp4', {
        Range: `bytes=0-${partSize - 1}`,
      });
      expect(small.done).toBe(true);
      expect(small.chunk.equals(media.subarray(0, partSize))).toBe(true);
      expect(await small.next()).toBeNull();

      const large = await protocol.handle('get', 'wvb://app.wvb/video.mp4', {
        Range: `bytes=0-${partSize}`,
      });
      expect(large.done).toBe(false);
      expect(large.chunk.length).toBe(partSize);
      expect((await large.next())?.equals(media.subarray(partSize, partSize + 1))).toBe(true);
      expect(await large.next()).toBeNull();

      const whole = await new BundleProtocol(await makeMediaSource(), {
        partSize: 4 * 1024 * 1024,
      }).handle('get', 'wvb://app.wvb/video.lz4.mp4');
      expect(whole.done).toBe(true);
      expect(whole.chunk.equals(media)).toBe(true);
    });

    it('sends HEAD and missing paths in one chunk', async () => {
      const protocol = new BundleProtocol(await makeMediaSource());

      const head = await protocol.handle('head', 'wvb://app.wvb/video.mp4');
      expect(head.status).toBe(200);
      expect(head.done).toBe(true);
      expect(head.chunk.length).toBe(0);

      const missing = await protocol.handle('get', 'wvb://app.wvb/missing.mp4');
      expect(missing.status).toBe(404);
      expect(missing.done).toBe(true);
    });
  });

  it("fails when the source's data checksum seed does not match the packed seed", async () => {
    const source = await makeSource({ dataRead: { checksum: { seed: 42 } } });
    const protocol = new BundleProtocol(source);
    const error = await protocol.handle('get', 'wvb://app.wvb/index.html').catch(e => e);
    expect(errorCode(error)).toBe<ErrorCode>('core.checksum_mismatch');
  });
});

describe('proxy protocol', () => {
  let port: number;
  let server: ServerType;

  beforeAll(async () => {
    port = await getPort();
    const app = new Hono();
    app.get('/index.html', c => {
      if (c.req.header('if-none-match') === '"v1"') {
        return c.body(null, 304, { etag: '"v1"' });
      }
      return c.html('<h1>proxied</h1>', 200, { etag: '"v1"' });
    });
    app.get('/api/data', c => c.json({ foo: c.req.query('foo') }));
    app.post('/api/echo', async c => c.json({ received: await c.req.json() }));
    server = serve({ fetch: app.fetch, port });
  });

  afterAll(
    () =>
      new Promise<void>((resolve, reject) => {
        if (server == null) {
          return resolve();
        }
        server.close(e => (e != null ? reject(e) : resolve()));
        if ('closeAllConnections' in server) {
          server.closeAllConnections();
        }
      })
  );

  it('proxies by host mapping', async () => {
    const protocol = new ProxyProtocol({ 'app.wvb': `http://localhost:${port}` });
    const resp = await protocol.handle('get', 'wvb://app.wvb/index.html');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>proxied</h1>');
  });

  it('appends the path and query of the request to the proxy target', async () => {
    const protocol = new ProxyProtocol({ 'app.wvb': `http://localhost:${port}` });
    const resp = await protocol.handle('get', 'wvb://app.wvb/api/data?foo=bar');
    expect(resp.status).toBe(200);
    expect(JSON.parse(resp.chunk.toString('utf8'))).toEqual({ foo: 'bar' });
  });

  it('rejects a host that is not mapped', async () => {
    const protocol = new ProxyProtocol({ 'app.wvb': `http://localhost:${port}` });
    const error = await protocol.handle('get', 'wvb://other.wvb/index.html').catch(e => e);
    expect(isWebviewBundleError(error)).toBe(true);
    // The code is typed: a core error code that does not exist fails to typecheck.
    assertType<ErrorCode | undefined>(errorCode(error));
    expect(errorCode(error)).toBe<ErrorCode>('core.cannot_resolve_proxy_server');
    expect(error.message).toMatch(/cannot resolve proxy server/);
  });

  it('passes an upstream 304 through', async () => {
    const protocol = new ProxyProtocol({ 'app.wvb': `http://localhost:${port}` });
    const resp = await protocol.handle('get', 'wvb://app.wvb/index.html', {
      'If-None-Match': '"v1"',
    });
    expect(resp.status).toBe(304);
    expect(resp.chunk.length).toBe(0);
  });

  it('forwards the request body to the proxy target', async () => {
    const protocol = new ProxyProtocol({ 'app.wvb': `http://localhost:${port}` });
    const resp = await protocol.handle(
      'post',
      'wvb://app.wvb/api/echo',
      { 'content-type': 'application/json' },
      Buffer.from(JSON.stringify({ hello: 'world' }))
    );
    expect(resp.status).toBe(200);
    expect(JSON.parse(resp.chunk.toString('utf8'))).toEqual({ received: { hello: 'world' } });
  });

  it('proxies with a custom resolver', async () => {
    const seen: string[] = [];
    const protocol = new ProxyProtocol(async uri => {
      seen.push(uri);
      return new URL(uri).hostname === 'app.wvb' ? `http://localhost:${port}` : null;
    });
    const resp = await protocol.handle('get', 'wvb://app.wvb/index.html');
    expect(resp.status).toBe(200);
    expect(resp.chunk.toString('utf8')).toBe('<h1>proxied</h1>');
    expect(seen).toEqual(['wvb://app.wvb/index.html']);

    // `null` means "do not proxy".
    await expect(protocol.handle('get', 'wvb://other.wvb/index.html')).rejects.toThrow(
      /cannot resolve proxy server/
    );
  });

  it('surfaces an error thrown by the custom resolver', async () => {
    const protocol = new ProxyProtocol(async () => {
      throw new Error('boom');
    });
    await expect(protocol.handle('get', 'wvb://app.wvb/index.html')).rejects.toThrow();
  });
});
