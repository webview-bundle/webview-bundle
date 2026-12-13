use crate::checksum::{CHECKSUM_LEN, make_checksum, parse_checksum, write_checksum};
use crate::header::Header;
#[cfg(feature = "async")]
use crate::reader::AsyncReader;
use crate::reader::Reader;
#[cfg(feature = "async")]
use crate::writer::AsyncWriter;
use crate::writer::Writer;
use crate::{ChecksumReadOptions, ChecksumWriteOptions, Compression};
use http::{HeaderMap, HeaderName, HeaderValue};
use minicbor::{Decoder, Encode, Encoder};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Seek, SeekFrom, Write};
use std::ops::{Deref, DerefMut};
#[cfg(feature = "async")]
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeek, AsyncSeekExt, AsyncWrite, AsyncWriteExt};

/// Metadata for a single file in the bundle.
///
/// An index entry contains:
/// - File location (offset and length in the data section)
/// - How the data is stored ([`Compression`])
/// - HTTP metadata (content-type, content-length)
/// - Optional HTTP headers for protocol serving
#[derive(Debug, PartialEq, Clone)]
pub struct IndexEntry {
  offset: u64,
  len: u64,
  content_type: String,
  content_length: u64,
  compression: Compression,
  pub(crate) chunk_size: u32,
  pub(crate) chunks: Vec<u32>,
  pub(crate) headers: HeaderMap,
}

impl IndexEntry {
  pub(crate) fn new(
    offset: u64,
    len: u64,
    compression: Compression,
    content_type: impl Into<String>,
    content_length: u64,
  ) -> Self {
    Self {
      offset,
      len,
      compression,
      content_type: content_type.into(),
      content_length,
      chunk_size: 0,
      chunks: Vec::new(),
      headers: HeaderMap::default(),
    }
  }

  /// Returns the MIME type of the file.
  pub fn content_type(&self) -> &str {
    &self.content_type
  }

  /// Returns the original file size, before any compression.
  pub fn content_length(&self) -> u64 {
    self.content_length
  }

  /// Returns how the data is stored in the data section.
  pub fn compression(&self) -> Compression {
    self.compression
  }

  /// Returns the original size of the chunks the data is split into.
  pub fn chunk_size(&self) -> u32 {
    self.chunk_size
  }

  pub fn chunks(&self) -> &[u32] {
    &self.chunks
  }

  /// Returns HTTP headers associated with this file.
  pub fn headers(&self) -> &HeaderMap {
    &self.headers
  }

  /// Returns the byte offset in the data section.
  pub fn offset(&self) -> u64 {
    self.offset
  }

  /// Returns `true` if the stored data length is zero.
  pub fn is_empty(&self) -> bool {
    self.len == 0
  }

  /// Returns the length of the stored data in bytes, without the chunk checksums.
  pub fn len(&self) -> u64 {
    self.len
  }
}

mod key {
  pub const OFFSET: u32 = 0;
  pub const LEN: u32 = 1;
  pub const COMPRESSION: u32 = 2;
  pub const CONTENT_TYPE: u32 = 3;
  pub const CONTENT_LENGTH: u32 = 4;
  pub const HEADERS: u32 = 5;
  pub const CHUNK_SIZE: u32 = 6;
  pub const CHUNKS: u32 = 7;
}

impl<C> Encode<C> for IndexEntry {
  fn encode<W: minicbor::encode::Write>(
    &self,
    e: &mut Encoder<W>,
    ctx: &mut C,
  ) -> Result<(), minicbor::encode::Error<W::Error>> {
    e.map(8)?
      .u32(key::OFFSET)?
      .u64(self.offset)?
      .u32(key::LEN)?
      .u64(self.len)?
      .u32(key::COMPRESSION)?;
    self.compression.encode(e, ctx)?;
    e.u32(key::CONTENT_TYPE)?
      .str(&self.content_type)?
      .u32(key::CONTENT_LENGTH)?
      .u64(self.content_length)?
      .u32(key::HEADERS)?;
    e.array(self.headers.len() as u64)?;
    for (name, value) in &self.headers {
      // Values are bytes, not text: HTTP allows bytes above 0x7F (obs-text) in them.
      e.array(2)?.str(name.as_str())?.bytes(value.as_bytes())?;
    }
    e.u32(key::CHUNK_SIZE)?
      .u32(self.chunk_size)?
      .u32(key::CHUNKS)?
      .array(self.chunks.len() as u64)?;
    for chunk in &self.chunks {
      e.u32(*chunk)?;
    }
    Ok(())
  }
}

impl<'b, C> minicbor::Decode<'b, C> for IndexEntry {
  fn decode(d: &mut Decoder<'b>, ctx: &mut C) -> Result<Self, minicbor::decode::Error> {
    let len = d
      .map()?
      .ok_or_else(|| minicbor::decode::Error::message("index entry must be a map"))?;

    let mut offset = None;
    let mut data_len = None;
    let mut comprerssion = None;
    let mut content_type = None;
    let mut content_length = None;
    let mut headers = HeaderMap::new();
    let mut chunk_size = None;
    let mut chunks = None;

    for _ in 0..len {
      match d.u32()? {
        key::OFFSET => offset = Some(d.u64()?),
        key::LEN => data_len = Some(d.u64()?),
        key::COMPRESSION => comprerssion = Some(Compression::decode(d, ctx)?),
        key::CONTENT_TYPE => content_type = Some(d.str()?.to_string()),
        key::CONTENT_LENGTH => content_length = Some(d.u64()?),
        key::HEADERS => headers = decode_headers(d)?,
        key::CHUNK_SIZE => chunk_size = Some(d.u32()?),
        key::CHUNKS => chunks = Some(decode_chunks(d)?),
        _ => d.skip()?,
      }
    }
    let missing =
      |name| minicbor::decode::Error::message(format!("missing index entry: \"{name}\""));
    let compression = comprerssion.ok_or_else(|| missing("compression"))?;
    let chunk_size = chunk_size.ok_or_else(|| missing("chunk_size"))?;
    let chunks = chunks.ok_or_else(|| missing("chunks"))?;
    Ok(IndexEntry {
      offset: offset.ok_or_else(|| missing("offset"))?,
      len: data_len.ok_or_else(|| missing("len"))?,
      compression,
      chunk_size,
      chunks,
      content_type: content_type.ok_or_else(|| missing("content_type"))?,
      content_length: content_length.ok_or_else(|| missing("content_length"))?,
      headers,
    })
  }
}

fn decode_chunks(d: &mut Decoder<'_>) -> Result<Vec<u32>, minicbor::decode::Error> {
  let len = d
    .array()?
    .ok_or_else(|| minicbor::decode::Error::message("chunks must be a definite-length array"))?;
  // The length comes from the bundle, so it only sizes the allocation up to a sane bound.
  let mut chunks = Vec::with_capacity(len.min(1 << 16) as usize);
  for _ in 0..len {
    chunks.push(d.u32()?);
  }
  Ok(chunks)
}

fn decode_headers(d: &mut Decoder<'_>) -> Result<HeaderMap, minicbor::decode::Error> {
  let len = d
    .array()?
    .ok_or_else(|| minicbor::decode::Error::message("headers mut be a array"))?;
  // The length comes from the bundle, so it only sizes the allocation up to a sane bound (and
  // `HeaderMap::with_capacity` panics past 32768).
  let mut headers = HeaderMap::with_capacity(len.min(1 << 6) as usize);
  for _ in 0..len {
    if d.array()? != Some(2) {
      return Err(minicbor::decode::Error::message(
        "header must be a [name, value] pair",
      ));
    }
    let name = HeaderName::try_from(d.str()?)
      .map_err(|_| minicbor::decode::Error::message("invalid header name"))?;
    let value = HeaderValue::from_bytes(d.bytes()?)
      .map_err(|_| minicbor::decode::Error::message("invalid header value"))?;
    headers.append(name, value);
  }
  Ok(headers)
}

#[derive(Debug, Default, PartialEq, Clone)]
pub(crate) struct IndexEntryMap(pub(crate) HashMap<String, IndexEntry>);

/// Bundle index mapping file paths to their metadata.
///
/// # Example
///
/// ```
/// use wvb::{Bundle, BundleEntry, Compression};
///
/// let mut builder = Bundle::builder();
/// builder.insert_entry(
///     "/index.html",
///     BundleEntry::new(b"<html></html>", Compression::Lz4, "text/html", None, None),
/// );
/// builder.insert_entry(
///     "/app.js",
///     BundleEntry::new(b"console.log('hello');", Compression::Lz4, "text/javascript", None, None),
/// );
/// let bundle = builder.build().unwrap();
///
/// let index = bundle.descriptor().index();
/// assert!(index.contains_path("/index.html"));
/// assert!(index.contains_path("/app.js"));
/// assert_eq!(index.entries().len(), 2);
/// ```
#[derive(Debug, Default, PartialEq, Clone)]
pub struct Index {
  entries: IndexEntryMap,
}

impl Index {
  /// Creates a new empty index.
  pub fn new() -> Self {
    Self::default()
  }

  /// Creates a new index with pre-allocated capacity.
  ///
  /// Use this when you know how many files will be in the bundle.
  pub fn new_with_capacity(capacity: usize) -> Self {
    Self {
      entries: IndexEntryMap(HashMap::with_capacity(capacity)),
    }
  }
}

impl<C> Encode<C> for IndexEntryMap {
  fn encode<W: minicbor::encode::Write>(
    &self,
    e: &mut Encoder<W>,
    ctx: &mut C,
  ) -> Result<(), minicbor::encode::Error<W::Error>> {
    let sorted: BTreeMap<&String, &IndexEntry> = self.0.iter().collect();
    e.map(sorted.len() as u64)?;
    for (path, entry) in sorted {
      e.str(path)?;
      entry.encode(e, ctx)?;
    }
    Ok(())
  }
}

impl<'b, C> minicbor::Decode<'b, C> for IndexEntryMap {
  fn decode(d: &mut Decoder<'b>, _ctx: &mut C) -> Result<Self, minicbor::decode::Error> {
    let len = d
      .map()?
      .ok_or_else(|| minicbor::decode::Error::message("index entry must be a map"))?;
    // The length comes from the bundle, so it only sizes the allocation up to a sane bound.
    let mut map = HashMap::with_capacity(len.min(1 << 16) as usize);
    for _ in 0..len {
      let path = d.str()?.to_string();
      map.insert(path, IndexEntry::decode(d, _ctx)?);
    }
    Ok(IndexEntryMap(map))
  }
}

impl Deref for IndexEntryMap {
  type Target = HashMap<String, IndexEntry>;
  fn deref(&self) -> &Self::Target {
    &self.0
  }
}

impl DerefMut for IndexEntryMap {
  fn deref_mut(&mut self) -> &mut Self::Target {
    &mut self.0
  }
}

impl Index {
  pub fn parse(buf: &[u8]) -> crate::Result<Self> {
    let entries: IndexEntryMap = minicbor::decode(buf).map_err(|e| crate::Error::CborDecode {
      message: format!("fail to decode index: {e}"),
    })?;
    Ok(Index { entries })
  }

  pub fn entries(&self) -> &HashMap<String, IndexEntry> {
    &self.entries
  }

  pub fn insert_entry<S: Into<String>>(
    &mut self,
    path: S,
    entry: IndexEntry,
  ) -> Option<IndexEntry> {
    self.entries.insert(path.into(), entry)
  }

  pub fn get_entry(&self, path: &str) -> Option<&IndexEntry> {
    self.entries.get(path)
  }

  pub fn get_entry_mut(&mut self, path: &str) -> Option<&mut IndexEntry> {
    self.entries.get_mut(path)
  }

  pub fn remove_entry(&mut self, path: &str) -> Option<IndexEntry> {
    self.entries.remove(path)
  }

  pub fn contains_path(&self, path: &str) -> bool {
    self.entries.contains_key(path)
  }

  pub fn to_vec(&self) -> crate::Result<Vec<u8>> {
    minicbor::to_vec(&self.entries).map_err(|e| crate::Error::CborEncode {
      message: format!("fail to encode index: {e}"),
    })
  }
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct IndexWriterOptions {
  pub checksum: ChecksumWriteOptions,
}

impl IndexWriterOptions {
  pub fn checksum(mut self, checksum: ChecksumWriteOptions) -> Self {
    self.checksum = checksum;
    self
  }
}

pub struct IndexWriter<W: Write> {
  w: W,
  options: IndexWriterOptions,
}

impl<W: Write> IndexWriter<W> {
  pub fn new(w: W) -> Self {
    Self {
      w,
      options: Default::default(),
    }
  }

  pub fn new_with_options(w: W, options: IndexWriterOptions) -> Self {
    Self { w, options }
  }

  pub fn set_options(&mut self, options: IndexWriterOptions) -> &mut Self {
    self.options = options;
    self
  }

  pub fn write_index(&mut self, index: &Index) -> crate::Result<Vec<u8>> {
    let bytes = index.to_vec()?;
    self.w.write_all(&bytes)?;
    Ok(bytes)
  }

  pub fn write_checksum(&mut self, checksum: u32) -> crate::Result<Vec<u8>> {
    let bytes = write_checksum(checksum);
    self.w.write_all(&bytes)?;
    Ok(bytes)
  }
}

impl<W: Write> Writer<Index> for IndexWriter<W> {
  fn write(&mut self, index: &Index) -> crate::Result<usize> {
    let mut bytes = vec![];
    bytes.extend(self.write_index(index)?);
    let checksum = make_checksum(self.options.checksum.seed, &bytes);
    bytes.extend(self.write_checksum(checksum)?);
    Ok(bytes.len())
  }
}

#[cfg(feature = "async")]
pub struct AsyncIndexWriter<W: AsyncWrite + Unpin> {
  w: W,
  options: IndexWriterOptions,
}

#[cfg(feature = "async")]
impl<W: AsyncWrite + Unpin> AsyncIndexWriter<W> {
  pub fn new(w: W) -> Self {
    Self {
      w,
      options: Default::default(),
    }
  }

  pub fn new_with_options(w: W, options: IndexWriterOptions) -> Self {
    Self { w, options }
  }

  pub fn set_options(&mut self, options: IndexWriterOptions) -> &mut Self {
    self.options = options;
    self
  }

  pub async fn write_index(&mut self, index: &Index) -> crate::Result<Vec<u8>> {
    let bytes = index.to_vec()?;
    self.w.write_all(&bytes).await?;
    Ok(bytes)
  }

  pub async fn write_checksum(&mut self, checksum: u32) -> crate::Result<Vec<u8>> {
    let bytes = write_checksum(checksum);
    self.w.write_all(&bytes).await?;
    Ok(bytes)
  }
}

#[cfg(feature = "async")]
impl<W: AsyncWrite + Unpin> AsyncWriter<Index> for AsyncIndexWriter<W> {
  async fn write(&mut self, index: &Index) -> crate::Result<usize> {
    let mut bytes = vec![];
    bytes.extend(self.write_index(index).await?);
    let checksum = make_checksum(self.options.checksum.seed, &bytes);
    bytes.extend(self.write_checksum(checksum).await?);
    Ok(bytes.len())
  }
}

fn read_index(header: &Header) -> (u64, Vec<u8>) {
  (
    Header::END_OFFSET,
    vec![0u8; header.index_size() as usize + CHECKSUM_LEN],
  )
}

fn read_checksum(header: &Header) -> (u64, [u8; CHECKSUM_LEN]) {
  (
    Header::END_OFFSET + header.index_size() as u64,
    [0u8; CHECKSUM_LEN],
  )
}

fn verify_and_parse(buf: &[u8], options: &IndexReadOptions) -> crate::Result<Index> {
  let (index, checksum) = buf.split_at(buf.len() - CHECKSUM_LEN);
  if options.checksum.verify
    && parse_checksum(checksum) != make_checksum(options.checksum.seed, index)
  {
    return Err(crate::Error::InvalidIndexChecksum);
  }
  Index::parse(index)
}

pub struct IndexReader<R: Read + Seek> {
  r: R,
  header: Header,
  options: IndexReadOptions,
}

/// How the index is read out of a bundle.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct IndexReadOptions {
  pub checksum: ChecksumReadOptions,
}

impl IndexReadOptions {
  pub fn checksum(mut self, checksum: ChecksumReadOptions) -> Self {
    self.checksum = checksum;
    self
  }
}

impl<R: Read + Seek> IndexReader<R> {
  pub fn new(r: R, header: Header) -> Self {
    Self::new_with_options(r, header, Default::default())
  }

  pub fn new_with_options(r: R, header: Header, options: IndexReadOptions) -> Self {
    Self { r, header, options }
  }

  /// Reads the index, verifying its checksum (unless the options turn that off) before parsing it.
  pub fn read_index(&mut self) -> crate::Result<Index> {
    let (offset, mut buf) = read_index(&self.header);
    self.r.seek(SeekFrom::Start(offset))?;
    self.r.read_exact(&mut buf)?;
    verify_and_parse(&buf, &self.options)
  }

  pub fn read_checksum(&mut self) -> crate::Result<u32> {
    let (offset, mut buf) = read_checksum(&self.header);
    self.r.seek(SeekFrom::Start(offset))?;
    self.r.read_exact(&mut buf)?;
    let checksum = parse_checksum(&buf);
    Ok(checksum)
  }
}

impl<R: Read + Seek> Reader<Index> for IndexReader<R> {
  fn read(&mut self) -> crate::Result<Index> {
    self.read_index()
  }
}

#[cfg(feature = "async")]
pub struct AsyncIndexReader<R: AsyncRead + AsyncSeek + Unpin> {
  r: R,
  header: Header,
  options: IndexReadOptions,
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> AsyncIndexReader<R> {
  pub fn new(r: R, header: Header) -> Self {
    Self::new_with_options(r, header, Default::default())
  }

  pub fn new_with_options(r: R, header: Header, options: IndexReadOptions) -> Self {
    Self { r, header, options }
  }

  pub async fn read_index(&mut self) -> crate::Result<Index> {
    let (offset, mut buf) = read_index(&self.header);
    self.r.seek(SeekFrom::Start(offset)).await?;
    self.r.read_exact(&mut buf).await?;
    verify_and_parse(&buf, &self.options)
  }

  pub async fn read_checksum(&mut self) -> crate::Result<u32> {
    let (offset, mut buf) = read_checksum(&self.header);
    self.r.seek(SeekFrom::Start(offset)).await?;
    self.r.read_exact(&mut buf).await?;
    let checksum = parse_checksum(&buf);
    Ok(checksum)
  }
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> AsyncReader<Index> for AsyncIndexReader<R> {
  async fn read(&mut self) -> crate::Result<Index> {
    self.read_index().await
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn verifies_checksum_before_parsing() {
    let mut index = Index::default();
    index.insert_entry(
      "/index.js",
      IndexEntry::new(0, 0, Compression::No, "text/javascript", 1),
    );
    let mut buf = vec![];
    IndexWriter::new(std::io::Cursor::new(&mut buf))
      .write(&index)
      .unwrap();
    // The entry map now declares 2^64 - 1 entries, which parsing would try to allocate for.
    buf[0] = 0xbb;
    let header = Header::new(crate::Version::V1, (buf.len() - CHECKSUM_LEN) as u32);
    let mut total = vec![];
    crate::HeaderWriter::new(std::io::Cursor::new(&mut total))
      .write(&header)
      .unwrap();
    total.extend(&buf);

    let err = IndexReader::new(std::io::Cursor::new(&total), header)
      .read()
      .unwrap_err();
    assert!(matches!(err, crate::Error::InvalidIndexChecksum), "{err:?}");
  }

  #[test]
  fn header_values_with_non_ascii_bytes_round_trip() {
    let mut index = Index::default();
    let mut entry = IndexEntry::new(0, 0, Compression::No, "application/pdf", 1);
    let disposition =
      HeaderValue::from_bytes("attachment; filename=\"résumé.pdf\"".as_bytes()).unwrap();
    entry
      .headers
      .insert(http::header::CONTENT_DISPOSITION, disposition.clone());
    index.insert_entry("/resume.pdf", entry);

    let mut buf = vec![];
    IndexWriter::new(std::io::Cursor::new(&mut buf))
      .write(&index)
      .unwrap();
    let parsed = Index::parse(&buf[..buf.len() - CHECKSUM_LEN]).unwrap();
    assert_eq!(
      parsed.get_entry("/resume.pdf").unwrap().headers()[http::header::CONTENT_DISPOSITION],
      disposition
    );
  }

  #[test]
  fn index() {
    let mut index = Index::default();
    let entry = IndexEntry::new(0, 0, Compression::Lz4, "application/javascript", 42);
    index.insert_entry("/index.jsx", entry);

    assert!(index.contains_path("/index.jsx"));
    assert_eq!(
      index
        .get_entry("/index.jsx")
        .map(|x| x.content_type().to_string())
        .unwrap(),
      "application/javascript"
    );
    assert_eq!(
      index
        .get_entry("/index.jsx")
        .map(|x| x.content_length())
        .unwrap(),
      42
    );
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_read_and_write() {
    use crate::HeaderWriter;
    use crate::Version;
    use std::io::Cursor;

    let mut index = Index::default();
    let entry = IndexEntry::new(0, 0, Compression::Lz4, "application/javascript", 55);
    index.insert_entry("/index.jsx", entry);

    let mut buf = vec![];
    let mut writer = AsyncIndexWriter::new(Cursor::new(&mut buf));
    writer.write(&index).await.unwrap();
    assert_eq!(
      buf,
      vec![
        161, 106, 47, 105, 110, 100, 101, 120, 46, 106, 115, 120, 168, 0, 0, 1, 0, 2, 1, 3, 118,
        97, 112, 112, 108, 105, 99, 97, 116, 105, 111, 110, 47, 106, 97, 118, 97, 115, 99, 114,
        105, 112, 116, 4, 24, 55, 5, 128, 6, 0, 7, 128, 95, 251, 225, 126
      ]
    );
    let header = Header::new(Version::V1, (buf.len() - CHECKSUM_LEN) as u32);
    let mut total = vec![];
    HeaderWriter::new(Cursor::new(&mut total))
      .write(&header)
      .unwrap();
    total.extend(&buf);
    let mut reader = AsyncIndexReader::new(Cursor::new(&total), header);
    let read_index = reader.read().await.unwrap();
    assert_eq!(read_index, index);
  }
}
