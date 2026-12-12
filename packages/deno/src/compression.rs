use serde::{Deserialize, Serialize};
use specta::Type;

/// How a file's data is stored in a bundle: `no` keeps it as-is (range requests read only the
/// chunks they cover, which suits media files) and `lz4` compresses it with LZ4.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum Compression {
  No,
  Lz4,
}

impl From<wvb::Compression> for Compression {
  fn from(value: wvb::Compression) -> Self {
    match value {
      wvb::Compression::No => Self::No,
      wvb::Compression::Lz4 => Self::Lz4,
    }
  }
}

impl From<Compression> for wvb::Compression {
  fn from(value: Compression) -> Self {
    match value {
      Compression::No => Self::No,
      Compression::Lz4 => Self::Lz4,
    }
  }
}
