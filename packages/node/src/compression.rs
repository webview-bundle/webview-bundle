use napi_derive::napi;

/// How a file's data is stored in the bundle.
#[napi(string_enum = "lowercase")]
pub enum Compression {
  /// Stored as-is so range requests read only the chunks they cover. Suits media files.
  No,
  /// Compressed with LZ4.
  Lz4,
}

impl From<Compression> for wvb::Compression {
  fn from(value: Compression) -> Self {
    match value {
      Compression::No => Self::No,
      Compression::Lz4 => Self::Lz4,
    }
  }
}

impl From<wvb::Compression> for Compression {
  fn from(value: wvb::Compression) -> Self {
    match value {
      wvb::Compression::No => Self::No,
      wvb::Compression::Lz4 => Self::Lz4,
    }
  }
}
