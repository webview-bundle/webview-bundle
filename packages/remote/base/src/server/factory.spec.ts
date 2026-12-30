import { Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { assert, describe, expect, it } from 'vitest';
import type { UpdateData } from '../schema.js';
import { generateUpdateDataSignatures } from '../signature.js';
import { buildServer } from './factory.js';

const [nodeMajor = 0, nodeMinor = 0] = process.versions.node.split('.').map(Number);
const hasMlDsa = nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 7);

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
