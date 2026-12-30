import { Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { getSignatureValue, signSignature } from './signature.js';

const [nodeMajor = 0, nodeMinor = 0] = process.versions.node.split('.').map(Number);
const hasMlDsa = nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 7);

describe('signSignature', () => {
  describe('ecdsa-secp256r1', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify']
      );
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'ecdsa-secp256r1', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify']
      );
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'ecdsa-secp256r1', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });
  });

  describe('ecdsa-secp384r1', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-384' },
        true,
        ['sign', 'verify']
      );
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'ecdsa-secp384r1', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-384' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-384' },
        true,
        ['sign', 'verify']
      );
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'ecdsa-secp384r1', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-384' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });
  });

  describe('ed25519', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
      ]);
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'ed25519', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'Ed25519' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
      ]);
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'ed25519', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'Ed25519' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });
  });

  describe('rsa-pkcs1-v1_5-sha256', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
      );
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'rsa-pkcs1-v1_5-sha256', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'RSASSA-PKCS1-v1_5' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
      );
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'rsa-pkcs1-v1_5-sha256', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'RSASSA-PKCS1-v1_5' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });
  });

  describe('rsa-pss-sha256', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        {
          name: 'RSA-PSS',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
      );
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'rsa-pss-sha256', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'RSA-PSS', saltLength: 32 },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        {
          name: 'RSA-PSS',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
      );
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'rsa-pss-sha256', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'RSA-PSS', saltLength: 32 },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a 32-byte salt when given no salt length', async () => {
      const message = Buffer.from('test message');
      const keyPair = await crypto.subtle.generateKey(
        {
          name: 'RSA-PSS',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
      );
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'rsa-pss-sha256', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'RSA-PSS', saltLength: 32 },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
      const verifiedWithAnotherSaltLength = await crypto.subtle.verify(
        { name: 'RSA-PSS', saltLength: 0 },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verifiedWithAnotherSaltLength).toBe(false);
    });
  });

  describe.skipIf(!hasMlDsa)('ml-dsa-44', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no ML-DSA overload; it generates a key pair.
      const keyPair = (await crypto.subtle.generateKey({ name: 'ML-DSA-44' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'ml-dsa-44', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ML-DSA-44' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no ML-DSA overload; it generates a key pair.
      const keyPair = (await crypto.subtle.generateKey({ name: 'ML-DSA-44' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'ml-dsa-44', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ML-DSA-44' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a raw-seed private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no `raw-seed` format, so this uses Node's own. They have no ML-DSA
      // overload either: a bare algorithm name types as a key or a key pair.
      const keyPair = (await webcrypto.subtle.generateKey('ML-DSA-44', true, [
        'sign',
        'verify',
      ])) as webcrypto.CryptoKeyPair;
      const privateKey = Buffer.from(
        await webcrypto.subtle.exportKey('raw-seed', keyPair.privateKey)
      );

      const signature = await signSignature(
        { algorithm: 'ml-dsa-44', key: { format: 'raw-seed', data: privateKey } },
        message
      );

      const verified = await webcrypto.subtle.verify(
        { name: 'ML-DSA-44' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(privateKey.length).toBe(32);
      expect(verified).toBe(true);
    });
  });

  describe.skipIf(!hasMlDsa)('ml-dsa-65', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no ML-DSA overload; it generates a key pair.
      const keyPair = (await crypto.subtle.generateKey({ name: 'ML-DSA-65' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'ml-dsa-65', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ML-DSA-65' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no ML-DSA overload; it generates a key pair.
      const keyPair = (await crypto.subtle.generateKey({ name: 'ML-DSA-65' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'ml-dsa-65', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ML-DSA-65' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a raw-seed private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no `raw-seed` format, so this uses Node's own. They have no ML-DSA
      // overload either: a bare algorithm name types as a key or a key pair.
      const keyPair = (await webcrypto.subtle.generateKey('ML-DSA-65', true, [
        'sign',
        'verify',
      ])) as webcrypto.CryptoKeyPair;
      const privateKey = Buffer.from(
        await webcrypto.subtle.exportKey('raw-seed', keyPair.privateKey)
      );

      const signature = await signSignature(
        { algorithm: 'ml-dsa-65', key: { format: 'raw-seed', data: privateKey } },
        message
      );

      const verified = await webcrypto.subtle.verify(
        { name: 'ML-DSA-65' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(privateKey.length).toBe(32);
      expect(verified).toBe(true);
    });
  });

  describe.skipIf(!hasMlDsa)('ml-dsa-87', () => {
    it('signs with a pkcs8 private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no ML-DSA overload; it generates a key pair.
      const keyPair = (await crypto.subtle.generateKey({ name: 'ML-DSA-87' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

      const signature = await signSignature(
        { algorithm: 'ml-dsa-87', key: { format: 'pkcs8', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ML-DSA-87' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a jwk private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no ML-DSA overload; it generates a key pair.
      const keyPair = (await crypto.subtle.generateKey({ name: 'ML-DSA-87' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      const signature = await signSignature(
        { algorithm: 'ml-dsa-87', key: { format: 'jwk', data: privateKey } },
        message
      );

      const verified = await crypto.subtle.verify(
        { name: 'ML-DSA-87' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(verified).toBe(true);
    });

    it('signs with a raw-seed private key', async () => {
      const message = Buffer.from('test message');
      // The DOM types have no `raw-seed` format, so this uses Node's own. They have no ML-DSA
      // overload either: a bare algorithm name types as a key or a key pair.
      const keyPair = (await webcrypto.subtle.generateKey('ML-DSA-87', true, [
        'sign',
        'verify',
      ])) as webcrypto.CryptoKeyPair;
      const privateKey = Buffer.from(
        await webcrypto.subtle.exportKey('raw-seed', keyPair.privateKey)
      );

      const signature = await signSignature(
        { algorithm: 'ml-dsa-87', key: { format: 'raw-seed', data: privateKey } },
        message
      );

      const verified = await webcrypto.subtle.verify(
        { name: 'ML-DSA-87' },
        keyPair.publicKey,
        new Uint8Array(Buffer.from(signature, 'base64')),
        new Uint8Array(message)
      );
      expect(privateKey.length).toBe(32);
      expect(verified).toBe(true);
    });
  });

  it.skipIf(hasMlDsa).each(['ml-dsa-44', 'ml-dsa-65', 'ml-dsa-87'] as const)(
    'rejects %s on a Node.js without ML-DSA',
    async algorithm => {
      await expect(
        signSignature(
          { algorithm, key: { format: 'raw-seed', data: Buffer.alloc(32) } },
          Buffer.from('test message')
        )
      ).rejects.toThrow('needs Node.js 24.7.0 or later');
    }
  );
});

describe('signSignature with a sign function', () => {
  it('returns the signature the function returns alone', async () => {
    const signature = await signSignature(async () => 'c2ln', Buffer.from('test message'));

    expect(signature).toBe('c2ln');
  });

  it('returns the signature the function returns with its algorithm', async () => {
    const signature = await signSignature(
      async () => ({ algorithm: 'ml-dsa-65', signature: 'c2ln' }),
      Buffer.from('test message')
    );

    expect(signature).toBe('c2ln');
  });

  it('passes the function the message', async () => {
    const message = Buffer.from('test message');
    let received: Buffer | undefined;

    await signSignature(async params => {
      received = params.message;
      return 'c2ln';
    }, message);

    expect(received).toEqual(message);
  });
});

describe('getSignatureValue', () => {
  it('stores the algorithm of a built-in signer', async () => {
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

    const value = await getSignatureValue(
      { id: 'release', sign: { algorithm: 'ed25519', key: { format: 'pkcs8', data: privateKey } } },
      Buffer.from('test message')
    );

    expect(value.id).toBe('release');
    expect(value.alg).toBe('ed25519');
    const verified = await crypto.subtle.verify(
      { name: 'Ed25519' },
      keyPair.publicKey,
      new Uint8Array(Buffer.from(value.sig, 'base64')),
      new Uint8Array(Buffer.from('test message'))
    );
    expect(verified).toBe(true);
  });

  it('stores a signature a function returns alone as custom', async () => {
    const value = await getSignatureValue(
      { id: 'release', sign: async () => 'c2ln' },
      Buffer.from('test message')
    );

    expect(value).toEqual({ id: 'release', alg: 'custom', sig: 'c2ln' });
  });

  it('stores the algorithm a function returns with its signature', async () => {
    const value = await getSignatureValue(
      { id: 'release', sign: async () => ({ algorithm: 'ml-dsa-87', signature: 'c2ln' }) },
      Buffer.from('test message')
    );

    expect(value).toEqual({ id: 'release', alg: 'ml-dsa-87', sig: 'c2ln' });
  });
});
