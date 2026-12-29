import { expect, it, vi } from 'vitest';
import { webviewBundleWorker } from './worker.js';

it('isolates update lookups by runtime version and channel', async () => {
  const update = {
    data: {
      id: '01936b84-8390-7000-8000-000000000000',
      createdAt: '2026-01-01T00:00:00.000Z',
      runtimeVersion: 3,
      bundles: [],
    },
    signatures: [],
  };
  const get = vi
    .fn()
    .mockImplementationOnce(async () => ({
      updateId: update.data.id,
      currentAt: update.data.createdAt,
    }))
    .mockImplementationOnce(async () => update);
  const worker = webviewBundleWorker();
  const response = await worker.request(
    '/update',
    {
      headers: {
        'wvb-update-protocol-version': '1',
        'wvb-runtime-version': '3',
        'wvb-update-channel': 'beta',
      },
    },
    { KV: { get }, BUCKET: { get: vi.fn() } }
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(update.data);
  expect(get.mock.calls).toEqual([
    ['channels/beta/updates/3/current.json', 'json'],
    [`channels/beta/updates/3/${update.data.id}.json`, 'json'],
  ]);
});

it('returns 204 for a runtime with no deployment', async () => {
  const get = vi.fn().mockImplementation(async () => null);
  const worker = webviewBundleWorker();
  const response = await worker.request(
    '/update',
    { headers: { 'wvb-update-protocol-version': '1', 'wvb-runtime-version': '4' } },
    { KV: { get }, BUCKET: { get: vi.fn() } }
  );
  expect(response.status).toBe(204);
  expect(get).toHaveBeenCalledExactlyOnceWith('updates/4/current.json', 'json');
});

it('does not expose storage errors as successful responses', async () => {
  const get = vi.fn().mockRejectedValue(new Error('storage unavailable'));
  const worker = webviewBundleWorker();
  const response = await worker.request(
    '/update',
    { headers: { 'wvb-update-protocol-version': '1', 'wvb-runtime-version': '1' } },
    { KV: { get }, BUCKET: { get: vi.fn() } }
  );
  expect(response.status).toBe(500);
});

it('streams the bundle stored under the uploader key', async () => {
  const get = vi.fn().mockImplementation(async () => ({
    body: new Response('bundle').body,
    size: 6,
    httpEtag: '"bundle"',
    writeHttpMetadata: vi.fn(),
  }));
  const worker = webviewBundleWorker();
  const response = await worker.request(
    '/bundles/main/v1',
    {},
    { KV: { get: vi.fn() }, BUCKET: { get } }
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('bundle');
  expect(response.headers.get('content-type')).toBe('application/webview-bundle');
  expect(get).toHaveBeenCalledExactlyOnceWith('bundles/main/v1.wvb');
});

it('serves the rest of a bundle for a range request', async () => {
  const head = vi
    .fn()
    .mockImplementation(async () => ({ size: 6, etag: 'bundle', httpEtag: '"bundle"' }));
  const get = vi.fn().mockImplementation(async (_key, options) => ({
    body: new Response(options == null ? 'bundle' : 'dle').body,
    size: 6,
    httpEtag: '"bundle"',
    writeHttpMetadata: vi.fn(),
  }));
  const worker = webviewBundleWorker();
  const request = (headers: Record<string, string>) =>
    worker.request(
      '/bundles/main/v1',
      { headers },
      { KV: { get: vi.fn() }, BUCKET: { get, head } }
    );

  const partial = await request({ range: 'bytes=3-', 'if-range': '"bundle"' });
  expect(partial.status).toBe(206);
  expect(partial.headers.get('content-range')).toBe('bytes 3-5/6');
  expect(partial.headers.get('content-length')).toBe('3');
  expect(await partial.text()).toBe('dle');
  expect(get).toHaveBeenLastCalledWith('bundles/main/v1.wvb', {
    range: { offset: 3, length: 3 },
    onlyIf: { etagMatches: 'bundle' },
  });

  const changed = await request({ range: 'bytes=3-', 'if-range': '"old"' });
  expect(changed.status).toBe(200);
  expect(await changed.text()).toBe('bundle');

  const outside = await request({ range: 'bytes=6-' });
  expect(outside.status).toBe(416);
  expect(outside.headers.get('content-range')).toBe('bytes */6');
});

it('returns 404 when a requested bundle does not exist', async () => {
  const worker = webviewBundleWorker();
  const response = await worker.request(
    '/bundles/main/missing',
    {},
    { KV: { get: vi.fn() }, BUCKET: { get: vi.fn().mockImplementation(async () => null) } }
  );
  expect(response.status).toBe(404);
});

it('honors strict signature policy', async () => {
  const update = {
    data: {
      id: '01936b84-8390-7000-8000-000000000000',
      createdAt: '2026-01-01T00:00:00.000Z',
      runtimeVersion: 1,
      bundles: [],
    },
    signatures: [],
  };
  const get = vi
    .fn()
    .mockImplementationOnce(async () => ({
      updateId: update.data.id,
      currentAt: update.data.createdAt,
    }))
    .mockImplementationOnce(async () => update);
  const response = await webviewBundleWorker({ signaturePolicy: 'strict' }).request(
    '/update',
    { headers: { 'wvb-update-protocol-version': '1', 'wvb-runtime-version': '1' } },
    { KV: { get }, BUCKET: { get: vi.fn() } }
  );
  expect(response.status).toBe(400);
});
