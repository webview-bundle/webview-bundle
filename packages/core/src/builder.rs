use crate::checksum::{CHECKSUM_LEN, make_checksum};
use crate::header::HeaderWriterOptions;
use crate::index::{Index, IndexEntry, IndexWriterOptions};
use crate::version::Version;
use crate::{
  Bundle, BundleDescriptor, ChecksumWriteOptions, Compression, Header, IndexWriter, Writer,
};
use http::HeaderMap;
use std::collections::HashMap;

pub const DEFAULT_CHUNK_SIZE: u32 = 64 * 1024;

/// The largest chunk size: an lz4 block of a chunk this size, even one that does not compress,
/// still has a length that fits in the `u32` the index records it in.
pub const MAX_CHUNK_SIZE: u32 = 1 << 31;

#[derive(Debug, PartialEq, Clone)]
pub struct BundleEntry {
  data: Vec<u8>,
  compression: Compression,
  chunk_size: u32,
  chunks: Vec<u32>,
  content_type: String,
  content_length: u64,
  pub headers: Option<HeaderMap>,
}

impl BundleEntry {
  pub fn new(
    data: &[u8],
    compression: Compression,
    content_type: impl Into<String>,
    headers: Option<HeaderMap>,
    chunk_size: Option<u32>,
  ) -> Self {
    let content_length = data.len() as u64;
    let chunk_size = chunk_size
      .unwrap_or(DEFAULT_CHUNK_SIZE)
      .clamp(1, MAX_CHUNK_SIZE);
    let (data, chunks) = match compression {
      Compression::Lz4 => {
        let mut compressed = Vec::new();
        let mut chunks = Vec::with_capacity(data.len().div_ceil(chunk_size as usize));
        for chunk in data.chunks(chunk_size as usize) {
          let block = lz4_flex::block::compress(chunk);
          chunks.push(block.len() as u32);
          compressed.extend_from_slice(&block);
        }
        (compressed, chunks)
      }
      Compression::No => (
        data.to_vec(),
        data
          .chunks(chunk_size as usize)
          .map(|chunk| chunk.len() as u32)
          .collect(),
      ),
    };
    Self {
      data,
      compression,
      chunk_size,
      chunks,
      content_type: content_type.into(),
      content_length,
      headers,
    }
  }

  pub fn data(&self) -> &[u8] {
    &self.data
  }

  pub fn compression(&self) -> Compression {
    self.compression
  }

  pub fn chunk_size(&self) -> u32 {
    self.chunk_size
  }

  pub fn chunks(&self) -> &[u32] {
    &self.chunks
  }

  pub(crate) fn stored_chunks(&self) -> Vec<&[u8]> {
    let mut offset = 0;
    self
      .chunks
      .iter()
      .map(|len| {
        let chunk = &self.data[offset..offset + *len as usize];
        offset += *len as usize;
        chunk
      })
      .collect()
  }

  pub fn is_empty(&self) -> bool {
    self.data.is_empty()
  }

  pub fn content_type(&self) -> &str {
    &self.content_type
  }

  pub fn content_length(&self) -> u64 {
    self.content_length
  }
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct BundleBuilderOptions {
  pub header: HeaderWriterOptions,
  pub index: IndexWriterOptions,
  pub data_checksum: ChecksumWriteOptions,
}

impl BundleBuilderOptions {
  pub fn header(mut self, options: HeaderWriterOptions) -> Self {
    self.header = options;
    self
  }

  pub fn index(mut self, options: IndexWriterOptions) -> Self {
    self.index = options;
    self
  }

  pub fn data_checksum(mut self, checksum: ChecksumWriteOptions) -> Self {
    self.data_checksum = checksum;
    self
  }
}

#[derive(Debug, Default)]
pub struct BundleBuilder {
  entries: HashMap<String, BundleEntry>,
  version: Version,
  options: BundleBuilderOptions,
}

impl BundleBuilder {
  pub fn new() -> Self {
    Self::default()
  }

  pub fn new_with_capacity(capacity: usize) -> Self {
    Self {
      entries: HashMap::with_capacity(capacity),
      ..Self::default()
    }
  }

  pub fn new_with_options(options: BundleBuilderOptions) -> Self {
    Self {
      options,
      ..Self::default()
    }
  }

  pub fn version(&self) -> Version {
    self.version
  }

  pub fn set_version(&mut self, version: Version) -> &mut Self {
    self.version = version;
    self
  }

  pub fn options(&self) -> &BundleBuilderOptions {
    &self.options
  }

  pub fn set_options(&mut self, options: BundleBuilderOptions) -> &mut Self {
    self.options = options;
    self
  }

  pub fn entries(&self) -> &HashMap<String, BundleEntry> {
    &self.entries
  }

  pub fn insert_entry<S: Into<String>, E: Into<BundleEntry>>(
    &mut self,
    path: S,
    entry: E,
  ) -> Option<BundleEntry> {
    let p: String = path.into();
    let e: BundleEntry = entry.into();
    self.entries.insert(p, e)
  }

  pub fn get_entry(&self, path: &str) -> Option<&BundleEntry> {
    self.entries.get(path)
  }

  pub fn get_entry_mut(&mut self, path: &str) -> Option<&mut BundleEntry> {
    self.entries.get_mut(path)
  }

  pub fn remove_entry(&mut self, path: &str) -> Option<BundleEntry> {
    self.entries.remove(path)
  }

  pub fn contains_path(&self, path: &str) -> bool {
    self.entries.contains_key(path)
  }

  pub fn build(&self) -> crate::Result<Bundle> {
    let index = self.build_index();
    let header = self.build_header(&index)?;
    let manifest = BundleDescriptor { header, index };
    let data = self.build_data();
    Ok(Bundle {
      descriptor: manifest,
      data,
    })
  }

  pub(crate) fn build_header(&self, index: &Index) -> crate::Result<Header> {
    let index_bytes_size =
      IndexWriter::new_with_options(&mut vec![], self.options().index).write(index)?;
    let index_size = (index_bytes_size - CHECKSUM_LEN) as u32;
    let header = Header::new(self.version(), index_size);
    Ok(header)
  }

  pub(crate) fn build_index(&self) -> Index {
    let mut index = Index::new_with_capacity(self.entries().len());
    let mut offset = 0;

    let mut entries: Vec<(&String, &BundleEntry)> = self.entries().iter().collect();
    entries.sort_by(|a, b| a.0.cmp(b.0));

    for (path, entry) in entries {
      let len = entry.data().len() as u64;
      let mut index_entry = IndexEntry::new(
        offset,
        len,
        entry.compression(),
        entry.content_type(),
        entry.content_length(),
      );
      index_entry.chunk_size = entry.chunk_size();
      index_entry.chunks = entry.chunks().to_vec();
      if let Some(headers) = entry.headers.as_ref() {
        index_entry.headers.clone_from(headers);
      }
      index.insert_entry(path, index_entry);
      offset += len;
      offset += (entry.stored_chunks().len() * CHECKSUM_LEN) as u64;
    }
    index
  }

  pub(crate) fn build_data(&self) -> Vec<u8> {
    let mut data = vec![];

    let mut entries: Vec<(&String, &BundleEntry)> = self.entries().iter().collect();
    entries.sort_by(|a, b| a.0.cmp(b.0));

    for (_path, entry) in entries {
      for chunk in entry.stored_chunks() {
        let checksum = make_checksum(self.options.data_checksum.seed, chunk);
        data.extend_from_slice(chunk);
        data.extend_from_slice(&checksum.to_be_bytes());
      }
    }
    data
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn chunk_size_is_clamped() {
    let entry = |chunk_size| {
      BundleEntry::new(
        b"abc",
        Compression::Lz4,
        "text/plain",
        None,
        Some(chunk_size),
      )
    };
    assert_eq!(entry(0).chunk_size(), 1);
    assert_eq!(entry(1024).chunk_size(), 1024);
    // An lz4 block of a larger chunk could be longer than the u32 its length is stored in.
    assert_eq!(entry(u32::MAX).chunk_size(), MAX_CHUNK_SIZE);
    assert!(lz4_flex::block::get_maximum_output_size(MAX_CHUNK_SIZE as usize) <= u32::MAX as usize);
  }
}
