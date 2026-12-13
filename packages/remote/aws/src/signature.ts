import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { KMSClient, SignCommand, SigningAlgorithmSpec } from '@aws-sdk/client-kms';
import type { SignatureAlgorithm, SignatureSignFn } from '@wvb/config/remote';
import { type AwsKmsClientConfigLike, getKmsClient } from './sdk.js';

export interface AwsKmsSignatureSignerConfig extends AwsKmsClientConfigLike {
  /** The KMS key to sign with: its ID, ARN, alias name or alias ARN. */
  keyId: string;
  /**
   * The KMS signing algorithm.
   *
   * A signature apps can verify with one of their algorithms is stored as that algorithm, and any
   * other as `custom`. `ECDSA_SHA_256` and `ML_DSA_SHAKE_256` sign with more than one key spec, so
   * with these the signer also reads the key's spec, which needs `kms:GetPublicKey` on the key as
   * well as `kms:Sign`.
   */
  algorithm: SigningAlgorithmSpec;
}

const AWS_KMS_MAX_RAW_MESSAGE_LENGTH = 4096;

export function awsKmsSignatureSigner(config: AwsKmsSignatureSignerConfig): SignatureSignFn {
  // By the key KMS signed with, which an alias can point elsewhere between signatures.
  const knownAlgorithms = new Map<string, Promise<SignatureAlgorithm | null>>();

  return async function sign(params) {
    const kms = await getKmsClient(config);
    const command = await getSignCommand(config, params.message);
    const output = await kms.send(command);
    const { Signature: signature, KeyId: signedKeyId = config.keyId } = output;
    if (signature == null) {
      throw new Error('Signature not found in KMS response');
    }
    let knownAlgorithm = knownAlgorithms.get(signedKeyId);
    if (knownAlgorithm == null) {
      knownAlgorithm = getKnownAlgorithm(kms, config.algorithm, signedKeyId);
      knownAlgorithms.set(signedKeyId, knownAlgorithm);
      knownAlgorithm.catch(() => knownAlgorithms.delete(signedKeyId));
    }
    const algorithm = await knownAlgorithm;
    if (algorithm == null) {
      return Buffer.from(signature).toString('base64');
    }
    return {
      algorithm,
      signature: encodeSignature(algorithm, signature).toString('base64'),
    };
  };
}

async function getSignCommand(
  { keyId, algorithm }: AwsKmsSignatureSignerConfig,
  message: Buffer
): Promise<SignCommand> {
  const { SignCommand } = await import('@aws-sdk/client-kms');
  const hash = getHash(algorithm);
  if (hash == null && message.length > AWS_KMS_MAX_RAW_MESSAGE_LENGTH) {
    throw new Error(
      `AWS KMS signs at most ${AWS_KMS_MAX_RAW_MESSAGE_LENGTH} bytes with ${algorithm}, but the update is ${message.length} bytes`
    );
  }
  return new SignCommand({
    KeyId: keyId,
    Message: new Uint8Array(hash == null ? message : createHash(hash).update(message).digest()),
    MessageType: hash == null ? 'RAW' : 'DIGEST',
    SigningAlgorithm: algorithm,
  });
}

/**
 * The hash to send KMS a digest of the message with, or `null` to send the message itself.
 *
 * KMS signs at most 4096 bytes of `RAW` message, so an algorithm whose first step hashes the
 * message is sent that hash instead: the signature is the same as KMS signing the message itself,
 * and verifies against the message. An algorithm that doesn't start by hashing the message alone
 * can only sign it as is.
 */
function getHash(algorithm: SigningAlgorithmSpec): 'sha256' | 'sha384' | 'sha512' | null {
  switch (algorithm) {
    case 'RSASSA_PKCS1_V1_5_SHA_256':
    case 'RSASSA_PSS_SHA_256':
    case 'ECDSA_SHA_256':
      return 'sha256';
    case 'RSASSA_PKCS1_V1_5_SHA_384':
    case 'RSASSA_PSS_SHA_384':
    case 'ECDSA_SHA_384':
      return 'sha384';
    case 'RSASSA_PKCS1_V1_5_SHA_512':
    case 'RSASSA_PSS_SHA_512':
    case 'ECDSA_SHA_512':
      return 'sha512';
    // Ed25519ph (RFC 8032) signs the SHA-512 of the message. It's not the `ed25519` that core
    // verifies, which is pure Ed25519.
    case 'ED25519_PH_SHA_512':
      return 'sha512';
    // Pure Ed25519 hashes the message together with the key and the nonce.
    case 'ED25519_SHA_512':
      return null;
    case 'ML_DSA_SHAKE_256':
      return null;
    case 'SM2DSA':
      return null;
    default: {
      const unknown: never = algorithm;
      throw new Error(`Unsupported AWS KMS signing algorithm: ${unknown}`);
    }
  }
}

/** The algorithm apps verify a signature with, or `null` when they have none for it. */
async function getKnownAlgorithm(
  kms: KMSClient,
  algorithm: SigningAlgorithmSpec,
  keyId: string
): Promise<SignatureAlgorithm | null> {
  switch (algorithm) {
    case 'RSASSA_PKCS1_V1_5_SHA_256':
      return 'rsa-pkcs1-v1_5-sha256';
    // RSA-PSS in KMS salts with as many bytes as its hash, 32, which is the salt apps verify with.
    case 'RSASSA_PSS_SHA_256':
      return 'rsa-pss-sha256';
    // KMS signs with these only with a P-384 key and an Ed25519 key.
    case 'ECDSA_SHA_384':
      return 'ecdsa-secp384r1';
    case 'ED25519_SHA_512':
      return 'ed25519';
    // A secp256k1 key signs with ECDSA_SHA_256 as well.
    case 'ECDSA_SHA_256':
      return (await getKeySpec(kms, keyId)) === 'ECC_NIST_P256' ? 'ecdsa-secp256r1' : null;
    case 'ML_DSA_SHAKE_256':
      switch (await getKeySpec(kms, keyId)) {
        case 'ML_DSA_44':
          return 'ml-dsa-44';
        case 'ML_DSA_65':
          return 'ml-dsa-65';
        case 'ML_DSA_87':
          return 'ml-dsa-87';
        default:
          return null;
      }
    default:
      return null;
  }
}

async function getKeySpec(kms: KMSClient, keyId: string) {
  const { GetPublicKeyCommand } = await import('@aws-sdk/client-kms');
  const { KeySpec: keySpec } = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }));
  return keySpec;
}

/** The signature as apps read it for the algorithm. */
function encodeSignature(algorithm: SignatureAlgorithm, signature: Uint8Array): Buffer {
  switch (algorithm) {
    // KMS returns an ECDSA signature DER-encoded, and apps read the two integers back to back.
    case 'ecdsa-secp256r1':
      return derToIeeeP1363(signature, 32);
    case 'ecdsa-secp384r1':
      return derToIeeeP1363(signature, 48);
    default:
      return Buffer.from(signature);
  }
}

/** Converts a DER `SEQUENCE { r INTEGER, s INTEGER }` to `r || s`, each `size` bytes. */
function derToIeeeP1363(der: Uint8Array, size: number): Buffer {
  const sequence = readDer(der, 0, 0x30);
  if (sequence.end !== der.length) {
    throw new Error('Invalid ECDSA signature from KMS');
  }
  const r = readDer(der, sequence.start, 0x02);
  const s = readDer(der, r.end, 0x02);
  if (s.end !== sequence.end) {
    throw new Error('Invalid ECDSA signature from KMS');
  }
  return Buffer.concat([
    toFixed(der.subarray(r.start, r.end), size),
    toFixed(der.subarray(s.start, s.end), size),
  ]);
}

function readDer(der: Uint8Array, offset: number, tag: number): { start: number; end: number } {
  if (der[offset] !== tag) {
    throw new Error('Invalid ECDSA signature from KMS');
  }
  let length = der[offset + 1] ?? 0;
  let start = offset + 2;
  if (length > 0x80) {
    const bytes = length - 0x80;
    length = 0;
    for (let i = 0; i < bytes; i += 1) {
      length = length * 0x100 + (der[start + i] ?? 0);
    }
    start += bytes;
  }
  const end = start + length;
  if (end > der.length) {
    throw new Error('Invalid ECDSA signature from KMS');
  }
  return { start, end };
}

function toFixed(integer: Uint8Array, size: number): Buffer {
  let start = 0;
  while (start < integer.length - 1 && integer[start] === 0) {
    start += 1;
  }
  const bytes = integer.subarray(start);
  if (bytes.length > size) {
    throw new Error('Invalid ECDSA signature from KMS');
  }
  return Buffer.concat([Buffer.alloc(size - bytes.length), bytes]);
}
