import { Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { assert, describe, expect, it, vi } from 'vitest';
import type { UpdateData } from '../schema.js';
import { generateUpdateDataSignatures } from '../signature.js';
import type { AccessContext, Config } from './config.js';
import { Exception } from './exception.js';
import { buildServer } from './factory.js';

const [nodeMajor = 0, nodeMinor = 0] = process.versions.node.split('.').map(Number);
const hasMlDsa = nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 7);

const UPDATE_HEADERS = {
  'wvb-update-protocol-version': '1',
  'wvb-runtime-version': '1',
};

function createServer(config: Partial<Config> = {}) {
  return buildServer({
    getUpdate: async () => null,
    download: async () => new Response('bundle'),
    access: false,
    ...config,
  });
}

describe('buildServer', () => {
  it.skipIf(!hasMlDsa)('should verifies signature which client expects', async () => {
    const updateData: UpdateData = {
      bundles: [{ version: '1.0.0', name: 'app', metadata: { foo: 'bar' }, integrity: 'sha256-a' }],
      runtimeVersion: 1,
      id: '2b4c3a1e-7d0f-4b8a-9c2e-1f3a5b7c9d0e',
      createdAt: '2026-12-13T00:00:00Z',
    };

    const keyPair = (await webcrypto.subtle.generateKey({ name: 'ML-DSA-65' }, true, [
      'sign',
      'verify',
    ])) as unknown as CryptoKeyPair;
    const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', keyPair.privateKey);
    const signatures = await generateUpdateDataSignatures(updateData, [
      {
        id: 'default',
        sign: {
          algorithm: 'ml-dsa-65',
          key: {
            format: 'pkcs8',
            data: Buffer.from(pkcs8),
          },
        },
      },
    ]);

    const server = buildServer({
      getUpdate: async () => ({
        data: updateData,
        signatures,
      }),
      download: async () => {},
    });
    const resp = await server.request('/update', {
      headers: {
        'wvb-update-protocol-version': '1',
        'wvb-runtime-version': '1',
        'wvb-expect-signature': 'key_id="default", alg="ml-dsa-65"',
      },
    });

    expect(resp.status).toBe(200);
    const body = new Uint8Array(await resp.arrayBuffer());

    const sigHeader = resp.headers.get('wvb-signature');
    assert(sigHeader != null);

    const sig = /sig="([^"]+)"/.exec(sigHeader)?.[1];
    assert(sig != null);

    const verified = await webcrypto.subtle.verify(
      'ML-DSA-65',
      keyPair.publicKey,
      new Uint8Array(Buffer.from(sig, 'base64')),
      new Uint8Array(body)
    );
    expect(verified).toBe(true);
    expect(JSON.parse(Buffer.from(body).toString('utf8'))).toEqual(updateData);
  });
});

describe('access', () => {
  it('should call the log with the context, status and duration', async () => {
    const log = vi.fn<(ctx: AccessContext) => void>();
    const server = createServer({ access: { log } });

    await server.request('/bundles/app/1.0.0');

    expect(log).toHaveBeenCalledOnce();
    const access = log.mock.calls[0]![0];
    expect(access.context.req.path).toBe('/bundles/app/1.0.0');
    expect(access.status).toBe(200);
    expect(access.duration).toBeGreaterThanOrEqual(0);
  });

  it('should wait for the async log before responding', async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const log = vi.fn(() => promise);
    const server = createServer({ access: { log } });

    const settled = vi.fn();
    const request = Promise.resolve(server.request('/bundles/app/1.0.0')).then(settled);
    await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
    await new Promise(r => setTimeout(r));
    expect(settled).not.toHaveBeenCalled();

    resolve();
    await request;
    expect(settled).toHaveBeenCalledOnce();
  });

  it.each([
    ['no update', '/update', UPDATE_HEADERS, 204],
    ['exception', '/update', {}, 400],
    ['unknown route', '/unknown', {}, 404],
  ])('should log the response status: %s', async (_, path, headers, status) => {
    const log = vi.fn();
    const server = createServer({ access: { log } });

    const resp = await server.request(path, { headers });

    expect(resp.status).toBe(status);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status }));
  });

  it('should log the status of the response replaced by handleError', async () => {
    const log = vi.fn();
    const server = createServer({
      access: { log },
      download: async () => {
        throw new Error('boom');
      },
      onError: () => {},
      handleError: () => new Response(null, { status: 503 }),
    });

    await server.request('/bundles/app/1.0.0');

    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 503 }));
  });

  it.each([
    [
      'throws',
      () => {
        throw new Error('log failed');
      },
    ],
    ['rejects', () => Promise.reject(new Error('log failed'))],
  ])('should keep the response when the log %s', async (_, log) => {
    const onError = vi.fn();
    const server = createServer({ access: { log }, onError });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(200);
    expect(await resp.text()).toBe('bundle');
    expect(onError).not.toHaveBeenCalled();
  });

  it('should respond without waiting for the log when waitUntil is available', async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const server = createServer({ access: { log: () => promise } });

    const resp = await server.request(
      '/bundles/app/1.0.0',
      {},
      {},
      { waitUntil, passThroughOnException: () => {}, props: {} }
    );

    expect(resp.status).toBe(200);
    expect(waitUntil).toHaveBeenCalledOnce();
    const settled = vi.fn();
    const logging = waitUntil.mock.calls[0]![0].then(settled);
    await new Promise(r => setTimeout(r));
    expect(settled).not.toHaveBeenCalled();

    resolve();
    await logging;
    expect(settled).toHaveBeenCalledOnce();
  });

  it('should not reject the promise passed to waitUntil when the log rejects', async () => {
    const error = new Error('log failed');
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const server = createServer({ access: { log: () => Promise.reject(error) } });

    const resp = await server.request(
      '/bundles/app/1.0.0',
      {},
      {},
      { waitUntil, passThroughOnException: () => {}, props: {} }
    );

    expect(resp.status).toBe(200);
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
  });
});

describe('forwarded download', () => {
  it('should log undefined status only for the forwarded request', async () => {
    const log = vi.fn<(ctx: AccessContext) => void>();
    const server = createServer({
      access: { log },
      download: async ({ bundleName }) =>
        bundleName === 'forwarded' ? undefined : new Response('bundle'),
    });

    const resp = await server.request('/bundles/forwarded/1.0.0');
    await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(200);
    expect(await resp.text()).toBe('');
    expect(log.mock.calls.map(([ctx]) => ctx.status)).toEqual([undefined, 200]);
  });

  it('should respond with an empty body when access is false', async () => {
    const server = createServer({ access: false, download: async () => undefined });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(200);
    expect(await resp.text()).toBe('');
  });
});

describe('handleException', () => {
  it('should respond with the exception by default, without reporting an error', async () => {
    const onError = vi.fn();
    const handleError = vi.fn();
    const server = createServer({ onError, handleError });

    const resp = await server.request('/update');

    expect(resp.status).toBe(400);
    expect(await resp.json()).toEqual({
      message: 'Unsupported update protocol version: (none)',
    });
    expect(onError).not.toHaveBeenCalled();
    expect(handleError).not.toHaveBeenCalled();
  });

  it.each([
    ['sync', () => new Response('custom', { status: 422 })],
    ['async', async () => new Response('custom', { status: 422 })],
  ])('should replace the response: %s', async (_, respond) => {
    const handleException = vi.fn(respond);
    const server = createServer({ handleException });

    const resp = await server.request('/update');

    expect(resp.status).toBe(422);
    expect(await resp.text()).toBe('custom');
    expect(handleException).toHaveBeenCalledExactlyOnceWith({
      context: expect.objectContaining({ req: expect.anything() }),
      exception: expect.any(Exception),
    });
  });

  it('should fall back to the default response when nothing is returned', async () => {
    const server = createServer({ handleException: () => undefined });

    const resp = await server.request('/update');

    expect(resp.status).toBe(400);
  });

  it('should be called once when the expected signature is missing', async () => {
    const handleException = vi.fn(() => undefined);
    const server = createServer({
      handleException,
      getUpdate: async () => ({
        data: {
          id: '2b4c3a1e-7d0f-4b8a-9c2e-1f3a5b7c9d0e',
          createdAt: '2026-12-13T00:00:00Z',
          runtimeVersion: 1,
          bundles: [],
        },
        signatures: [],
      }),
    });

    const resp = await server.request('/update', {
      headers: { ...UPDATE_HEADERS, 'wvb-expect-signature': 'key_id="default", alg="ed25519"' },
    });

    expect(resp.status).toBe(400);
    expect(await resp.json()).toEqual({ message: 'Missing expect signature' });
    expect(handleException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        exception: expect.objectContaining({ type: 'missing_expect_signature' }),
      })
    );
  });

  it.each([
    ['access log on', { log: () => {} }],
    ['access log off', false],
  ])('should fall back when it resolves to undefined: %s', async (_, access) => {
    const handleException = (async () => undefined) as unknown as Config['handleException'];
    const server = createServer({ access, handleException });

    const resp = await server.request('/update');

    expect(resp.status).toBe(400);
  });

  it('should fall back to the default response when it rejects', async () => {
    const error = new Error('handler failed');
    const server = createServer({ handleException: () => Promise.reject(error) });

    const resp = await server.request('/update');

    expect(resp.status).toBe(400);
  });
});

describe('unexpected error', () => {
  const error = new Error('secret detail');
  const download = async () => {
    throw error;
  };

  it('should hide the detail of the error from the response', async () => {
    const server = createServer({ download, onError: () => {} });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(500);
    expect(await resp.json()).toEqual({ message: 'Internal server error' });
  });

  it('should report the error to onError', async () => {
    const onError = vi.fn();
    const server = createServer({ download, onError });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(500);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error }));
  });

  it('should call handleError after onError settles', async () => {
    const calls: string[] = [];
    const server = createServer({
      download,
      onError: async () => {
        await new Promise(r => setTimeout(r));
        calls.push('onError');
      },
      handleError: () => {
        calls.push('handleError');
        return undefined;
      },
    });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(calls).toEqual(['onError', 'handleError']);
    expect(resp.status).toBe(500);
    expect(await resp.json()).toEqual({ message: 'Internal server error' });
  });

  it.each([
    ['sync', () => new Response('custom', { status: 503 })],
    ['async', async () => new Response('custom', { status: 503 })],
  ])('should replace the response with handleError: %s', async (_, respond) => {
    const handleError = vi.fn(respond);
    const server = createServer({ download, onError: () => {}, handleError });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(503);
    expect(await resp.text()).toBe('custom');
    expect(handleError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error }));
  });

  it('should respond with the HTTPException without calling the error callbacks', async () => {
    const onError = vi.fn();
    const handleError = vi.fn();
    const server = createServer({
      download: async () => {
        throw new HTTPException(403, { message: 'forbidden' });
      },
      onError,
      handleError,
    });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(403);
    expect(await resp.text()).toBe('forbidden');
    expect(onError).not.toHaveBeenCalled();
    expect(handleError).not.toHaveBeenCalled();
  });

  it('should still respond when onError rejects', async () => {
    const reportError = new Error('report failed');
    const onError = () => Promise.reject(reportError);

    const fallback = await createServer({ download, onError }).request('/bundles/app/1.0.0');
    const handled = await createServer({
      download,
      onError,
      handleError: () => new Response('custom', { status: 503 }),
    }).request('/bundles/app/1.0.0');

    expect(fallback.status).toBe(500);
    expect(handled.status).toBe(503);
  });

  it('should fall back to the default response when handleError rejects', async () => {
    const handlerError = new Error('handler failed');
    const server = createServer({
      download,
      onError: () => {},
      handleError: () => Promise.reject(handlerError),
    });

    const resp = await server.request('/bundles/app/1.0.0');

    expect(resp.status).toBe(500);
    expect(await resp.json()).toEqual({ message: 'Internal server error' });
  });
});

describe('custom app', () => {
  it('should log requests to the routes added after building', async () => {
    const log = vi.fn();
    const app = new Hono();
    const server = createServer({ app, access: { log } });
    server.get('/health', c => c.text('ok'));

    const resp = await server.request('/health');

    expect(server).toBe(app);
    expect(resp.status).toBe(200);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 200 }));
  });
});
