import { Buffer } from 'node:buffer';

export type SigningKeyFormat = 'pkcs8' | 'jwk' | 'raw-seed';

export type SignatureSigningKeyConfig =
  | {
      format: 'jwk';
      data: JsonWebKey;
    }
  | {
      format: Exclude<SigningKeyFormat, 'jwk'>;
      data: Buffer;
    };

export type SignatureSignConfig =
  | {
      algorithm: 'ecdsa-secp256r1' | 'ecdsa-secp384r1';
      key: SignatureSigningKeyConfig;
    }
  | {
      algorithm: 'rsa-pkcs1-v1_5-sha256';
      key: SignatureSigningKeyConfig;
    }
  | {
      algorithm: 'rsa-pss-sha256';
      key: SignatureSigningKeyConfig;
    }
  | {
      algorithm: 'ed25519';
      key: SignatureSigningKeyConfig;
    }
  | {
      algorithm: 'ml-dsa-44' | 'ml-dsa-65' | 'ml-dsa-87';
      key: SignatureSigningKeyConfig;
    };

export type SignatureAlgorithm = SignatureSignConfig['algorithm'];

export interface SignatureSignFnResult {
  /** The algorithm the signature was made with, which apps verify it with. */
  algorithm?: SignatureAlgorithm;
  /** The base64 signature. */
  signature: string;
}

export type SignatureSignFn = (params: {
  message: Buffer;
}) => Promise<string | SignatureSignFnResult>;
export type SignatureSigner = SignatureSignConfig | SignatureSignFn;

export async function signSignature(signer: SignatureSigner, message: Buffer): Promise<string> {
  const { signature } = await sign(signer, message);
  return signature;
}

async function sign(
  signer: SignatureSigner,
  message: Buffer
): Promise<{ algorithm: SignatureAlgorithm | 'custom'; signature: string }> {
  if (typeof signer === 'function') {
    const signed = await signer({ message });

    if (typeof signed === 'string') {
      return {
        algorithm: 'custom',
        signature: signed,
      };
    }

    if (signed.algorithm == null) {
      return {
        algorithm: 'custom',
        signature: signed.signature,
      };
    }

    return {
      algorithm: signed.algorithm,
      signature: signed.signature,
    };
  }

  const { key } = signer;
  const signingKey =
    key.format === 'jwk'
      ? await crypto.subtle.importKey(key.format, key.data, importKeyAlg(signer), true, ['sign'])
      : await crypto.subtle.importKey(
          // The DOM types have no `raw-seed` format yet; Node's WebCrypto imports ML-DSA keys in it.
          key.format as 'pkcs8',
          new Uint8Array(key.data),
          importKeyAlg(signer),
          true,
          ['sign']
        );
  const signed = await crypto.subtle.sign(signAlg(signer), signingKey, new Uint8Array(message));
  const signedBuf = Buffer.from(signed);

  return { algorithm: signer.algorithm, signature: signedBuf.toString('base64') };
}

export interface SignatureConfig {
  /** @default default */
  id?: string;
  sign: SignatureSigner;
}
export type ResolvedSignatureConfig = Required<SignatureConfig>;

export async function getSignatureValue(
  sig: ResolvedSignatureConfig,
  message: Buffer
): Promise<{
  id: string;
  alg: string;
  sig: string;
}> {
  const { algorithm, signature } = await sign(sig.sign, message);

  return {
    id: sig.id,
    alg: algorithm,
    sig: signature,
  };
}

function importKeyAlg(
  config: SignatureSignConfig
): AlgorithmIdentifier | RsaHashedImportParams | EcKeyAlgorithm | KeyAlgorithm {
  switch (config.algorithm) {
    case 'ecdsa-secp256r1':
      return {
        name: 'ECDSA',
        namedCurve: 'P-256',
      };
    case 'ecdsa-secp384r1':
      return {
        name: 'ECDSA',
        namedCurve: 'P-384',
      };
    case 'ed25519':
      return { name: 'Ed25519' };
    case 'rsa-pkcs1-v1_5-sha256':
      return {
        name: 'RSASSA-PKCS1-v1_5',
        hash: 'SHA-256',
      };
    case 'rsa-pss-sha256':
      return {
        name: 'RSA-PSS',
        hash: 'SHA-256',
      };
    case 'ml-dsa-44':
      return { name: 'ML-DSA-44' };
    case 'ml-dsa-65':
      return { name: 'ML-DSA-65' };
    case 'ml-dsa-87':
      return { name: 'ML-DSA-87' };
  }
}

function signAlg(
  config: SignatureSignConfig
): AlgorithmIdentifier | RsaPssParams | EcdsaParams | KeyAlgorithm {
  switch (config.algorithm) {
    // Each curve with the hash core verifies it with (`p256` and `p384`'s default digests).
    case 'ecdsa-secp256r1':
      return {
        name: 'ECDSA',
        hash: 'SHA-256',
      };
    case 'ecdsa-secp384r1':
      return {
        name: 'ECDSA',
        hash: 'SHA-384',
      };
    case 'ed25519':
      return { name: 'Ed25519' };
    case 'rsa-pkcs1-v1_5-sha256':
      return { name: 'RSASSA-PKCS1-v1_5' };
    case 'rsa-pss-sha256':
      return {
        name: 'RSA-PSS',
        saltLength: 32,
      };
    case 'ml-dsa-44':
      return { name: 'ML-DSA-44' };
    case 'ml-dsa-65':
      return { name: 'ML-DSA-65' };
    case 'ml-dsa-87':
      return { name: 'ML-DSA-87' };
  }
}
