/// How an entry's data is stored in the bundle.
///
/// - `No`: stored as-is. Range requests read only the chunks they cover, which suits media files.
/// - `Lz4`: compressed with LZ4.
#[derive(uniffi::Enum, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Compression {
  No,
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
