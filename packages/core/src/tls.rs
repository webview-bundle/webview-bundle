use rustls::crypto::{CryptoProvider, aws_lc_rs};

pub(crate) fn ensure_crypto_provider() {
  if CryptoProvider::get_default().is_none() {
    let _ = aws_lc_rs::default_provider().install_default();
  }
}
