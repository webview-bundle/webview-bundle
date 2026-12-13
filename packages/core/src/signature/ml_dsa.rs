use crate::signature::SignatureVerifier;
use base64ct::{Base64, Encoding};
use ml_dsa::pkcs8::DecodePublicKey;
use ml_dsa::signature::Verifier;
use ml_dsa::{EncodedSignature, EncodedVerifyingKey, MlDsaParams, Signature, VerifyingKey};

fn from_public_key_bytes<P: MlDsaParams>(bytes: &[u8]) -> crate::Result<VerifyingKey<P>> {
  let encoded = EncodedVerifyingKey::<P>::try_from(bytes).map_err(|_| {
    crate::Error::invalid_signature_key(format!(
      "an ML-DSA public key is {} bytes, not {}",
      EncodedVerifyingKey::<P>::default().len(),
      bytes.len()
    ))
  })?;
  Ok(VerifyingKey::decode(&encoded))
}

fn verify<P: MlDsaParams>(
  key: &VerifyingKey<P>,
  message: &[u8],
  signature: &str,
) -> crate::Result<()> {
  let bytes = Base64::decode_vec(signature).map_err(|_| crate::Error::InvalidSignature)?;
  let encoded = EncodedSignature::<P>::try_from(bytes.as_slice())
    .map_err(|_| crate::Error::InvalidSignature)?;
  let signature = Signature::<P>::decode(&encoded).ok_or(crate::Error::InvalidSignature)?;
  // `Verifier` verifies pure ML-DSA with an empty context.
  key
    .verify(message, &signature)
    .map_err(|_| crate::Error::SignatureVerifyFailed)
}

macro_rules! ml_dsa_verifier {
  ($(#[$doc:meta])* $name:ident, $params:ty) => {
    $(#[$doc])*
    #[derive(Debug, Clone)]
    pub struct $name {
      key: VerifyingKey<$params>,
    }

    impl $name {
      /// From the public key as FIPS 204 encodes it (`pkEncode`), as WebCrypto exports it as
      /// `raw-public`.
      pub fn from_public_key_bytes(bytes: &[u8]) -> crate::Result<Self> {
        Ok(Self { key: from_public_key_bytes(bytes)? })
      }

      /// From the public key in a DER `SubjectPublicKeyInfo`, as WebCrypto exports it as `spki`.
      pub fn from_public_key_der(bytes: &[u8]) -> crate::Result<Self> {
        let key =
          VerifyingKey::from_public_key_der(bytes).map_err(crate::Error::invalid_signature_key)?;
        Ok(Self { key })
      }

      /// From the public key in a PEM `SubjectPublicKeyInfo` (`-----BEGIN PUBLIC KEY-----`).
      pub fn from_public_key_pem(pem: &str) -> crate::Result<Self> {
        let key =
          VerifyingKey::from_public_key_pem(pem).map_err(crate::Error::invalid_signature_key)?;
        Ok(Self { key })
      }
    }

    impl SignatureVerifier for $name {
      async fn verify(&self, message: &[u8], signature: &str) -> crate::Result<()> {
        verify(&self.key, message, signature)
      }
    }
  };
}

ml_dsa_verifier!(
  /// ML-DSA-44 (NIST security category 2): 1,312-byte public keys, 2,420-byte signatures.
  MlDsa44,
  ml_dsa::MlDsa44
);
ml_dsa_verifier!(
  /// ML-DSA-65 (NIST security category 3): 1,952-byte public keys, 3,309-byte signatures.
  MlDsa65,
  ml_dsa::MlDsa65
);
ml_dsa_verifier!(
  /// ML-DSA-87 (NIST security category 5): 2,592-byte public keys, 4,627-byte signatures.
  MlDsa87,
  ml_dsa::MlDsa87
);
