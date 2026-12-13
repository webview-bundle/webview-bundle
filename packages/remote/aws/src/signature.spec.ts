import { Buffer } from 'node:buffer';
import {
  createHash,
  generateKeyPairSync,
  sign as signNode,
  verify as verifyNode,
} from 'node:crypto';
import { GetPublicKeyCommand, type KeySpec, KMSClient, SignCommand } from '@aws-sdk/client-kms';
import { getSignatureValue } from '@wvb/config/remote';
import { describe, expect, it, vi } from 'vitest';
import { awsKmsSignatureSigner } from './signature.js';

function mockKms(params: {
  keySpec?: KeySpec;
  signature: Uint8Array | ((message: Uint8Array) => Uint8Array);
}) {
  const kmsClient = new KMSClient({ region: 'us-east-1' });
  const send = vi.spyOn(kmsClient, 'send').mockImplementation(async (command: unknown) => {
    if (command instanceof GetPublicKeyCommand) {
      return { KeySpec: params.keySpec };
    }
    if (command instanceof SignCommand) {
      const { signature } = params;
      return {
        Signature: typeof signature === 'function' ? signature(command.input.Message!) : signature,
      };
    }
    throw new Error('Unexpected KMS command');
  });
  return { kmsClient, send };
}

function commandsOf(send: ReturnType<typeof mockKms>['send']) {
  return send.mock.calls.map(([command]) => command.constructor.name);
}

describe('message', () => {
  it.each([
    ['RSASSA_PKCS1_V1_5_SHA_256', 'sha256'],
    ['RSASSA_PSS_SHA_384', 'sha384'],
    ['RSASSA_PSS_SHA_512', 'sha512'],
    ['ECDSA_SHA_512', 'sha512'],
    ['ED25519_PH_SHA_512', 'sha512'],
  ] as const)('sends KMS the %s digest of the message', async (algorithm, hash) => {
    const { kmsClient, send } = mockKms({ signature: new Uint8Array([1]) });
    const message = Buffer.alloc(5000, 'a');

    await awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm })({ message });

    expect(send.mock.calls.at(-1)![0].input).toEqual({
      KeyId: 'key',
      Message: new Uint8Array(createHash(hash).update(message).digest()),
      MessageType: 'DIGEST',
      SigningAlgorithm: algorithm,
    });
  });

  it.each(['ED25519_SHA_512', 'ML_DSA_SHAKE_256', 'SM2DSA'] as const)(
    'sends KMS the message itself for %s, up to 4096 bytes',
    async algorithm => {
      const { kmsClient, send } = mockKms({ keySpec: 'ML_DSA_65', signature: new Uint8Array([1]) });
      const sign = awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm });

      await sign({ message: Buffer.alloc(4096, 'a') });
      expect(send.mock.calls.at(-1)![0].input).toMatchObject({
        MessageType: 'RAW',
        Message: new Uint8Array(Buffer.alloc(4096, 'a')),
      });

      const sent = send.mock.calls.length;
      await expect(sign({ message: Buffer.alloc(4097, 'a') })).rejects.toThrow(
        `AWS KMS signs at most 4096 bytes with ${algorithm}, but the update is 4097 bytes`
      );
      expect(send).toHaveBeenCalledTimes(sent);
    }
  );
});

describe('algorithm', () => {
  it.each([
    ['RSASSA_PKCS1_V1_5_SHA_256', 'rsa-pkcs1-v1_5-sha256'],
    ['RSASSA_PSS_SHA_256', 'rsa-pss-sha256'],
    ['ED25519_SHA_512', 'ed25519'],
  ] as const)('serves a %s signature as %s', async (algorithm, known) => {
    const { kmsClient, send } = mockKms({ signature: new Uint8Array([1, 2, 3]) });

    const signed = await awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm })({
      message: Buffer.from('update'),
    });

    expect(signed).toEqual({ algorithm: known, signature: 'AQID' });
    expect(commandsOf(send)).toEqual(['SignCommand']);
  });

  it.each([
    ['ML_DSA_44', 'ml-dsa-44'],
    ['ML_DSA_65', 'ml-dsa-65'],
    ['ML_DSA_87', 'ml-dsa-87'],
  ] as const)('serves an ML-DSA signature of a %s key as %s', async (keySpec, known) => {
    const { kmsClient, send } = mockKms({ keySpec, signature: new Uint8Array([1, 2, 3]) });

    const signed = await awsKmsSignatureSigner({
      kmsClient,
      keyId: 'key',
      algorithm: 'ML_DSA_SHAKE_256',
    })({ message: Buffer.from('update') });

    expect(signed).toEqual({ algorithm: known, signature: 'AQID' });
    expect(send.mock.calls[0]![0].input).toEqual({ KeyId: 'key' });
    expect(commandsOf(send)).toEqual(['GetPublicKeyCommand', 'SignCommand']);
  });

  it.each([
    ['RSASSA_PKCS1_V1_5_SHA_384'],
    ['RSASSA_PSS_SHA_512'],
    ['ECDSA_SHA_512'],
    ['ED25519_PH_SHA_512'],
    ['SM2DSA'],
  ] as const)(
    'serves a %s signature, which apps have no algorithm for, as custom',
    async algorithm => {
      const { kmsClient, send } = mockKms({ signature: new Uint8Array([1, 2, 3]) });

      const signed = await awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm })({
        message: Buffer.from('update'),
      });

      expect(signed).toBe('AQID');
      expect(commandsOf(send)).toEqual(['SignCommand']);
    }
  );

  it.each([
    ['ECDSA_SHA_256', 'ECC_SECG_P256K1'],
    ['ML_DSA_SHAKE_256', undefined],
  ] as const)('serves a %s signature of a %s key as custom', async (algorithm, keySpec) => {
    const { kmsClient } = mockKms({ keySpec, signature: new Uint8Array([1, 2, 3]) });

    const signed = await awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm })({
      message: Buffer.from('update'),
    });

    expect(signed).toBe('AQID');
  });

  it('reads the key spec once', async () => {
    const { kmsClient, send } = mockKms({ keySpec: 'ML_DSA_65', signature: new Uint8Array([1]) });
    const sign = awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm: 'ML_DSA_SHAKE_256' });

    await sign({ message: Buffer.from('one') });
    await sign({ message: Buffer.from('two') });

    expect(commandsOf(send)).toEqual(['GetPublicKeyCommand', 'SignCommand', 'SignCommand']);
  });

  it('reads the key spec again after reading it fails', async () => {
    const { kmsClient, send } = mockKms({ keySpec: 'ML_DSA_65', signature: new Uint8Array([1]) });
    send.mockRejectedValueOnce(new Error('AccessDeniedException'));
    const sign = awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm: 'ML_DSA_SHAKE_256' });

    await expect(sign({ message: Buffer.from('one') })).rejects.toThrow('AccessDeniedException');
    expect(await sign({ message: Buffer.from('two') })).toEqual({
      algorithm: 'ml-dsa-65',
      signature: 'AQ==',
    });
  });

  it('stores the algorithm with the signature', async () => {
    const { kmsClient } = mockKms({ keySpec: 'ML_DSA_87', signature: new Uint8Array([1, 2, 3]) });

    const value = await getSignatureValue(
      {
        id: 'pq',
        sign: awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm: 'ML_DSA_SHAKE_256' }),
      },
      Buffer.from('update')
    );

    expect(value).toEqual({ id: 'pq', alg: 'ml-dsa-87', sig: 'AQID' });
  });
});

describe('ECDSA', () => {
  it.each([
    ['ECDSA_SHA_256', 'ECC_NIST_P256', 'P-256', 'sha256', 'ecdsa-secp256r1', 64],
    ['ECDSA_SHA_384', 'ECC_NIST_P384', 'P-384', 'sha384', 'ecdsa-secp384r1', 96],
  ] as const)(
    'serves a %s signature as the two integers back to back that apps read',
    async (algorithm, keySpec, namedCurve, hash, known, length) => {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve });
      const message = Buffer.from('update');
      // KMS signs the digest and returns the signature DER-encoded.
      const { kmsClient } = mockKms({
        keySpec,
        signature: digest => {
          expect(Buffer.from(digest)).toEqual(createHash(hash).update(message).digest());
          return signNode(hash, message, { key: privateKey, dsaEncoding: 'der' });
        },
      });

      const signed = await awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm })({
        message,
      });

      expect(signed).toMatchObject({ algorithm: known });
      const signature = Buffer.from((signed as { signature: string }).signature, 'base64');
      expect(signature.length).toBe(length);
      expect(
        verifyNode(hash, message, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
      ).toBe(true);
    }
  );

  it('pads short integers and drops the sign byte of long ones', async () => {
    // SEQUENCE { INTEGER 0x01, INTEGER 0x00ff } — `s` has a leading zero to keep it positive.
    const der = new Uint8Array([0x30, 0x07, 0x02, 0x01, 0x01, 0x02, 0x02, 0x00, 0xff]);
    const { kmsClient } = mockKms({ signature: der });

    const signed = await awsKmsSignatureSigner({
      kmsClient,
      keyId: 'key',
      algorithm: 'ECDSA_SHA_384',
    })({ message: Buffer.from('update') });

    const signature = Buffer.from((signed as { signature: string }).signature, 'base64');
    expect(signature).toEqual(
      Buffer.concat([Buffer.alloc(47), Buffer.from([0x01]), Buffer.alloc(47), Buffer.from([0xff])])
    );
  });

  it.each([
    ['not a sequence', [0x31, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01]],
    ['truncated', [0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01]],
    ['trailing bytes', [0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00]],
    [
      'an integer too long for the curve',
      [0x30, 0x35, 0x02, 0x31, ...Array(49).fill(1), 0x02, 0x00],
    ],
  ] as const)('rejects a DER signature that is %s', async (_, der) => {
    const { kmsClient } = mockKms({ signature: new Uint8Array(der) });
    const sign = awsKmsSignatureSigner({ kmsClient, keyId: 'key', algorithm: 'ECDSA_SHA_384' });

    await expect(sign({ message: Buffer.from('update') })).rejects.toThrow(
      'Invalid ECDSA signature from KMS'
    );
  });
});

it('throws when KMS returns no signature', async () => {
  const kmsClient = new KMSClient({ region: 'us-east-1' });
  vi.spyOn(kmsClient, 'send').mockImplementation(async () => ({}));
  const sign = awsKmsSignatureSigner({
    kmsClient,
    keyId: 'key',
    algorithm: 'RSASSA_PKCS1_V1_5_SHA_256',
  });

  await expect(sign({ message: Buffer.from('update') })).rejects.toThrow(
    'Signature not found in KMS response'
  );
});
