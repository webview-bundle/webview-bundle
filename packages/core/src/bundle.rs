use crate::builder::BundleBuilder;
use crate::checksum::{CHECKSUM_LEN, make_checksum, parse_checksum};
use crate::header::{Header, HeaderReadOptions, HeaderReader, HeaderWriter};
use crate::index::{Index, IndexEntry, IndexReadOptions, IndexReader, IndexWriter};
use crate::reader::Reader;
use crate::writer::Writer;
use std::io::{Cursor, Read, Seek, SeekFrom, Write};
#[cfg(feature = "async")]
use std::ops::RangeInclusive;

#[cfg(feature = "async")]
use crate::{
  AsyncHeaderReader, AsyncHeaderWriter, AsyncIndexReader, AsyncIndexWriter, AsyncReader,
  AsyncWriter,
};
use crate::{ChecksumReadOptions, Compression};
#[cfg(feature = "async")]
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeek, AsyncSeekExt, AsyncWrite, AsyncWriteExt};

/// How entry data is read out of a bundle's data section.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DataReadOptions {
  pub checksum: ChecksumReadOptions,
}

impl DataReadOptions {
  pub fn checksum(mut self, checksum: ChecksumReadOptions) -> Self {
    self.checksum = checksum;
    self
  }
}

/// Bundle metadata including header and index information.
///
/// A `BundleDescriptor` contains the header and index of a bundle without loading
/// the full file data. This is useful for:
///
/// - Reading bundle metadata without loading all files
/// - Lazy-loading files on demand from a reader
/// - Inspecting bundle contents efficiently
///
/// # Example
///
/// ```no_run
/// # use wvb::{AsyncBundleReader, AsyncReader, BundleDescriptor};
/// # async {
/// # use tokio::fs::File;
/// let mut file = File::open("app.wvb").await.unwrap();
/// let mut reader = AsyncBundleReader::new(&mut file);
/// let descriptor = AsyncReader::<BundleDescriptor>::read(&mut reader).await.unwrap();
///
/// // Check if file exists
/// if descriptor.index().contains_path("/index.html") {
///     // Load file on demand
///     let data = descriptor.async_get_data(&mut file, "/index.html").await.unwrap();
/// }
/// # };
/// ```
#[derive(Debug, PartialEq, Clone)]
pub struct BundleDescriptor {
  pub(crate) header: Header,
  pub(crate) index: Index,
}

impl BundleDescriptor {
  /// Returns a reference to the bundle header.
  pub fn header(&self) -> &Header {
    &self.header
  }

  /// Returns a reference to the bundle index.
  pub fn index(&self) -> &Index {
    &self.index
  }

  /// Reads the data from the bundle using the provided reader.
  ///
  /// Returns `None` if the path doesn't exist in the bundle.
  ///
  /// # Arguments
  ///
  /// * `reader` - A reader positioned at the start of the bundle file
  /// * `path` - File path in the bundle (e.g., "/index.html")
  pub fn get_data<R: Read + Seek>(&self, reader: R, path: &str) -> crate::Result<Option<Vec<u8>>> {
    self.get_data_with_options(reader, path, DataReadOptions::default())
  }

  /// Reads the data from the bundle with options.
  ///
  /// Returns `None` if the path doesn't exist in the bundle, and
  /// [`crate::Error::ChecksumMismatch`] if the entry's data is corrupted.
  pub fn get_data_with_options<R: Read + Seek>(
    &self,
    reader: R,
    path: &str,
    options: DataReadOptions,
  ) -> crate::Result<Option<Vec<u8>>> {
    if !self.index.contains_path(path) {
      return Ok(None);
    }
    let entry = self.index.get_entry(path).unwrap();
    let mut reader =
      BundleDataReader::new_with_options(reader, self.header.index_end_offset(), options);
    let data = reader.read_entry_data(entry)?;
    Ok(Some(data))
  }

  /// Asynchronously reads the data from the bundle.
  ///
  /// Returns `None` if the path doesn't exist in the bundle.
  #[cfg(feature = "async")]
  pub async fn async_get_data<R: AsyncRead + AsyncSeek + Unpin>(
    &self,
    reader: R,
    path: &str,
  ) -> crate::Result<Option<Vec<u8>>> {
    self
      .async_get_data_with_options(reader, path, DataReadOptions::default())
      .await
  }

  /// Asynchronously reads the data from the bundle.
  ///
  /// Returns `None` if the path doesn't exist in the bundle, and
  /// [`crate::Error::ChecksumMismatch`] if the entry's data is corrupted.
  #[cfg(feature = "async")]
  pub async fn async_get_data_with_options<R: AsyncRead + AsyncSeek + Unpin>(
    &self,
    reader: R,
    path: &str,
    options: DataReadOptions,
  ) -> crate::Result<Option<Vec<u8>>> {
    if !self.index.contains_path(path) {
      return Ok(None);
    }
    let entry = self.index.get_entry(path).unwrap();
    let mut reader =
      AsyncBundleDataReader::new_with_options(reader, self.header.index_end_offset(), options);
    let data = reader.read_entry_data(entry).await?;
    Ok(Some(data))
  }

  /// Asynchronously reads byte ranges of the file data, returning the bytes of each range in
  /// order. Each range is an inclusive byte range of the original data, within
  /// `0..content_length`.
  ///
  /// Returns `None` if the path doesn't exist in the bundle.
  #[cfg(feature = "async")]
  pub async fn async_get_data_ranges<R: AsyncRead + AsyncSeek + Unpin>(
    &self,
    reader: R,
    path: &str,
    ranges: &[RangeInclusive<u64>],
  ) -> crate::Result<Option<Vec<Vec<u8>>>> {
    self
      .async_get_data_ranges_with_options(reader, path, ranges, DataReadOptions::default())
      .await
  }

  /// Asynchronously reads byte ranges of the file data with options. See
  /// [`async_get_data_ranges`](Self::async_get_data_ranges).
  #[cfg(feature = "async")]
  pub async fn async_get_data_ranges_with_options<R: AsyncRead + AsyncSeek + Unpin>(
    &self,
    reader: R,
    path: &str,
    ranges: &[RangeInclusive<u64>],
    options: DataReadOptions,
  ) -> crate::Result<Option<Vec<Vec<u8>>>> {
    let Some(entry) = self.index.get_entry(path) else {
      return Ok(None);
    };
    let mut reader =
      AsyncBundleDataReader::new_with_options(reader, self.header.index_end_offset(), options);
    let data = reader.read_entry_data_ranges(entry, ranges).await?;
    Ok(Some(data))
  }

  /// Streams the file data, or the `range` of it, from `reader` one part at a time.
  ///
  /// Returns `None` if the path doesn't exist in the bundle.
  #[cfg(feature = "async")]
  pub fn async_stream_data<R: AsyncRead + AsyncSeek + Unpin>(
    &self,
    reader: R,
    path: &str,
    range: Option<RangeInclusive<u64>>,
  ) -> crate::Result<Option<EntryStream<R>>> {
    self.async_stream_data_with_options(reader, path, range, DataReadOptions::default())
  }

  /// Streams the file data with options. See [`async_stream_data`](Self::async_stream_data).
  #[cfg(feature = "async")]
  pub fn async_stream_data_with_options<R: AsyncRead + AsyncSeek + Unpin>(
    &self,
    reader: R,
    path: &str,
    range: Option<RangeInclusive<u64>>,
    options: DataReadOptions,
  ) -> crate::Result<Option<EntryStream<R>>> {
    let Some(entry) = self.index.get_entry(path) else {
      return Ok(None);
    };
    EntryStream::new(
      reader,
      self.header.index_end_offset(),
      entry,
      range,
      options,
    )
    .map(Some)
  }
}

/// A complete bundle including metadata and file data.
///
/// A `Bundle` contains all the data from a `.wvb` file in memory. Use this when:
///
/// - You need to access multiple files frequently
/// - The bundle is small enough to fit in memory
/// - You're building a new bundle to write to disk
///
/// For large bundles or when you only need a few files, consider using
/// `BundleDescriptor` instead to load files on demand.
///
/// # Example
///
/// ```no_run
/// # use wvb::{AsyncBundleReader, AsyncReader, Bundle};
/// # async {
/// # use tokio::fs::File;
/// // Read entire bundle into memory
/// let mut file = File::open("app.wvb").await.unwrap();
/// let mut reader = AsyncBundleReader::new(&mut file);
/// let bundle = AsyncReader::<Bundle>::read(&mut reader).await.unwrap();
///
/// // Access files directly
/// let html = bundle.get_data("/index.html").unwrap().unwrap();
/// let css = bundle.get_data("/style.css").unwrap().unwrap();
/// # };
/// ```
#[derive(Debug, PartialEq, Clone)]
pub struct Bundle {
  pub(crate) descriptor: BundleDescriptor,
  pub(crate) data: Vec<u8>,
}

impl Bundle {
  /// Creates a new bundle builder.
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
  /// let bundle = builder.build().unwrap();
  /// ```
  pub fn builder() -> BundleBuilder {
    BundleBuilder::new()
  }

  /// Creates a new bundle builder with pre-allocated capacity.
  ///
  /// Use this when you know approximately how many files you'll add.
  pub fn builder_with_capacity(capacity: usize) -> BundleBuilder {
    BundleBuilder::new_with_capacity(capacity)
  }

  /// Returns a reference to the bundle descriptor (header and index).
  pub fn descriptor(&self) -> &BundleDescriptor {
    &self.descriptor
  }

  /// Retrieves file data by path.
  ///
  /// Returns `None` if the path doesn't exist in the bundle.
  ///
  /// # Example
  ///
  /// ```
  /// # use wvb::{Bundle, BundleEntry, Compression};
  /// let mut builder = Bundle::builder();
  /// builder.insert_entry("/test.txt", BundleEntry::new(b"hello", Compression::Lz4, "text/plain", None, None));
  /// let bundle = builder.build().unwrap();
  ///
  /// let data = bundle.get_data("/test.txt").unwrap().unwrap();
  /// assert_eq!(data, b"hello");
  /// ```
  pub fn get_data(&self, path: &str) -> crate::Result<Option<Vec<u8>>> {
    self.get_data_with_options(path, DataReadOptions::default())
  }

  /// Retrieves file data by path, using the checksum policy in [`DataReadOptions`].
  ///
  /// Returns `None` if the path doesn't exist in the bundle, and
  /// [`crate::Error::ChecksumMismatch`] if the entry's data is corrupted.
  pub fn get_data_with_options(
    &self,
    path: &str,
    options: DataReadOptions,
  ) -> crate::Result<Option<Vec<u8>>> {
    if !self.descriptor.index.contains_path(path) {
      return Ok(None);
    }
    let entry = self.descriptor.index.get_entry(path).unwrap();
    let mut reader = BundleDataReader::new_with_options(Cursor::new(&self.data), 0, options);
    let data = reader.read_entry_data(entry)?;
    Ok(Some(data))
  }
}

#[cfg(feature = "async")]
const READ_BUFFER: usize = 1024 * 1024;

#[cfg(feature = "async")]
pub const DEFAULT_STREAM_PART_SIZE: usize = 1024 * 1024;

#[derive(Debug, Clone, Copy)]
struct Chunk {
  /// Offset of the stored chunk within the entry's data, counting the checksums before it.
  // Only read by the async readers.
  #[cfg_attr(not(feature = "async"), allow(dead_code))]
  offset: u64,
  /// Stored length, without the checksum.
  len: usize,
  /// Offset of the chunk within the original data.
  start: u64,
  /// Original length.
  decoded_len: usize,
}

impl Chunk {
  /// The chunk's original bytes within `data`, the entry's original data.
  fn of<'a>(&self, data: &'a mut [u8]) -> &'a mut [u8] {
    &mut data[self.start as usize..self.start as usize + self.decoded_len]
  }
}

fn entry_chunks(entry: &IndexEntry) -> crate::Result<Vec<Chunk>> {
  let invalid = |message: &'static str| Err(crate::Error::compression_decode(message));
  let content_length = entry.content_length();
  if content_length == 0 {
    if !entry.is_empty() || !entry.chunks().is_empty() {
      return invalid("chunks do not match the content length");
    }
    return Ok(Vec::new());
  }
  let chunk_size = entry.chunk_size() as u64;
  if chunk_size == 0 {
    return invalid("chunk size should not be 0");
  }
  let count = content_length.div_ceil(chunk_size);
  if entry.chunks().len() as u64 != count {
    return invalid("chunks do not match the content length");
  }
  let mut chunks = Vec::with_capacity(count as usize);
  let (mut offset, mut stored) = (0u64, 0u64);
  for (i, &len) in entry.chunks().iter().enumerate() {
    let start = i as u64 * chunk_size;
    let decoded_len = chunk_size.min(content_length - start) as usize;
    let len = len as usize;
    if entry.compression() == Compression::No && len != decoded_len {
      return invalid("chunks do not match the content length");
    }
    chunks.push(Chunk {
      offset,
      len,
      start,
      decoded_len,
    });
    offset += (len + CHECKSUM_LEN) as u64;
    stored += len as u64;
  }
  if stored != entry.len() {
    return invalid("chunks do not match the stored length");
  }
  Ok(chunks)
}

fn verify_chunk_bytes(
  stored: &[u8],
  checksum: &[u8],
  options: &DataReadOptions,
) -> crate::Result<()> {
  if options.checksum.verify
    && make_checksum(options.checksum.seed, stored) != parse_checksum(checksum)
  {
    return Err(crate::Error::ChecksumMismatch);
  }
  Ok(())
}

fn decompress_chunk_bytes(input: &[u8], output: &mut [u8]) -> crate::Result<()> {
  let decoded =
    lz4_flex::block::decompress_into(input, output).map_err(crate::Error::compression_decode)?;
  if decoded != output.len() {
    return Err(crate::Error::compression_decode(
      "chunk does not decode to its original length",
    ));
  }
  Ok(())
}

fn read_chunk_bytes<R: Read>(
  r: &mut R,
  compression: Compression,
  chunk: &Chunk,
  buf: &mut Vec<u8>,
  output: &mut [u8],
  options: &DataReadOptions,
) -> crate::Result<()> {
  let mut checksum = [0u8; CHECKSUM_LEN];
  match compression {
    Compression::No => {
      r.read_exact(output)?;
      r.read_exact(&mut checksum)?;
      verify_chunk_bytes(output, &checksum, options)
    }
    Compression::Lz4 => {
      buf.resize(chunk.len, 0);
      r.read_exact(buf)?;
      r.read_exact(&mut checksum)?;
      verify_chunk_bytes(buf, &checksum, options)?;
      decompress_chunk_bytes(buf, output)
    }
  }
}

#[cfg(feature = "async")]
async fn async_read_chunk_bytes<R: AsyncRead + Unpin>(
  r: &mut R,
  compression: Compression,
  chunk: &Chunk,
  buf: &mut Vec<u8>,
  output: &mut [u8],
  options: &DataReadOptions,
) -> crate::Result<()> {
  let mut checksum = [0u8; CHECKSUM_LEN];
  match compression {
    Compression::No => {
      r.read_exact(output).await?;
      r.read_exact(&mut checksum).await?;
      verify_chunk_bytes(output, &checksum, options)
    }
    Compression::Lz4 => {
      buf.resize(chunk.len, 0);
      r.read_exact(buf).await?;
      r.read_exact(&mut checksum).await?;
      verify_chunk_bytes(buf, &checksum, options)?;
      decompress_chunk_bytes(buf, output)
    }
  }
}

#[cfg(feature = "async")]
fn check_range(entry: &IndexEntry, range: &RangeInclusive<u64>) -> crate::Result<()> {
  let len = entry.content_length();
  if range.start() > range.end() || *range.end() >= len {
    return Err(crate::Error::Io(std::io::Error::new(
      std::io::ErrorKind::InvalidInput,
      format!(
        "range {}-{} is out of the entry data of {len} bytes",
        range.start(),
        range.end()
      ),
    )));
  }
  Ok(())
}

#[cfg(feature = "async")]
fn covered_chunks<'a>(
  chunks: &'a [Chunk],
  chunk_size: u32,
  range: &RangeInclusive<u64>,
) -> &'a [Chunk] {
  let chunk_size = chunk_size as u64;
  &chunks[(range.start() / chunk_size) as usize..=(range.end() / chunk_size) as usize]
}

/// Reads an entry's original data, or a range of it, one part (of about 1 MiB by default) at a
/// time, so only about a part is held in memory regardless of the entry's size.
///
/// Each chunk is verified, per the [`DataReadOptions`], before any of its bytes are returned,
/// so a corrupted entry fails with [`crate::Error::ChecksumMismatch`] instead of yielding its
/// corrupted part.
#[cfg(feature = "async")]
pub struct EntryStream<R> {
  r: tokio::io::BufReader<R>,
  offset: u64,
  compression: Compression,
  chunks: Vec<Chunk>,
  next_chunk: usize,
  pos: u64,
  end: u64,
  started: bool,
  options: DataReadOptions,
  part_size: usize,
  buf: Vec<u8>,
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> EntryStream<R> {
  fn new(
    r: R,
    base_offset: u64,
    entry: &IndexEntry,
    range: Option<RangeInclusive<u64>>,
    options: DataReadOptions,
  ) -> crate::Result<Self> {
    let (pos, end) = match &range {
      Some(range) => {
        check_range(entry, range)?;
        (*range.start(), *range.end() + 1)
      }
      None => (0, entry.content_length()),
    };
    let chunks = entry_chunks(entry)?;
    let next_chunk = match entry.chunk_size() {
      0 => 0,
      chunk_size => (pos / chunk_size as u64) as usize,
    };
    // The stored bytes of the chunks this stream reads, so that a small entry or range does not
    // allocate the whole read buffer.
    let last_chunk = match entry.chunk_size() {
      0 => 0,
      chunk_size => (end.saturating_sub(1) / chunk_size as u64) as usize,
    };
    let stored = match (chunks.get(next_chunk), chunks.get(last_chunk)) {
      (Some(first), Some(last)) => {
        (last.offset + (last.len + CHECKSUM_LEN) as u64 - first.offset) as usize
      }
      _ => 0,
    };
    Ok(Self {
      r: tokio::io::BufReader::with_capacity(READ_BUFFER.min(stored.max(1)), r),
      offset: base_offset + entry.offset(),
      compression: entry.compression(),
      chunks,
      next_chunk,
      pos,
      end,
      started: false,
      options,
      part_size: DEFAULT_STREAM_PART_SIZE,
      buf: Vec::new(),
    })
  }

  /// Sets the size of the parts [`Self::next_part`] returns, about (default:
  /// [`DEFAULT_STREAM_PART_SIZE`]). A part ends at a chunk boundary, so it is rounded up to
  /// one. Larger parts mean fewer calls for a consumer with a high per-call cost, at the cost of
  /// holding more of the entry in memory at once.
  pub fn set_part_size(mut self, part_size: usize) -> Self {
    self.part_size = part_size.max(1);
    self
  }

  pub fn remaining(&self) -> u64 {
    self.end - self.pos
  }

  /// Returns the next part of the data, or `None` once it is fully read.
  ///
  /// The stream ends at the first error: `None` follows it.
  pub async fn next_part(&mut self) -> crate::Result<Option<Vec<u8>>> {
    let part = self.read_part().await;
    if part.is_err() {
      // A failed read stops partway through a chunk, so reading on would return the bytes after
      // it in place of the next part.
      self.pos = self.end;
    }
    part
  }

  async fn read_part(&mut self) -> crate::Result<Option<Vec<u8>>> {
    if self.pos >= self.end {
      return Ok(None);
    }

    if !self.started {
      let offset = self.offset + self.chunks[self.next_chunk].offset;
      self.r.seek(SeekFrom::Start(offset)).await?;
      self.started = true;
    }

    // Chunks are read straight into the part until it holds about `part_size` bytes, so a
    // consumer is not called once per (small) chunk.
    let len = self.part_size.min((self.end - self.pos) as usize);
    let mut part = Vec::with_capacity(len + self.chunks[self.next_chunk].decoded_len);

    while part.len() < len {
      let chunk = self.chunks[self.next_chunk];
      let at = part.len();
      part.resize(at + chunk.decoded_len, 0);
      async_read_chunk_bytes(
        &mut self.r,
        self.compression,
        &chunk,
        &mut self.buf,
        &mut part[at..],
        &self.options,
      )
      .await?;
      self.next_chunk += 1;
      let pos = self.pos + at as u64;
      let to = (self.end.min(chunk.start + chunk.decoded_len as u64) - chunk.start) as usize;
      part.truncate(at + to);
      if pos > chunk.start {
        part.drain(at..at + (pos - chunk.start) as usize);
      }
    }
    self.pos += part.len() as u64;
    Ok(Some(part))
  }
}

pub(crate) struct BundleDataReader<R: Read + Seek> {
  r: R,
  base_offset: u64,
  options: DataReadOptions,
}

impl<R: Read + Seek> BundleDataReader<R> {
  pub fn new_with_options(r: R, base_offset: u64, options: DataReadOptions) -> Self {
    Self {
      r,
      base_offset,
      options,
    }
  }

  pub fn read_entry_data(&mut self, entry: &IndexEntry) -> crate::Result<Vec<u8>> {
    let chunks = entry_chunks(entry)?;
    let mut data = vec![0u8; entry.content_length() as usize];
    self
      .r
      .seek(SeekFrom::Start(self.base_offset + entry.offset()))?;
    let mut buf = Vec::new();
    for chunk in &chunks {
      read_chunk_bytes(
        &mut self.r,
        entry.compression(),
        chunk,
        &mut buf,
        chunk.of(&mut data),
        &self.options,
      )?;
    }
    Ok(data)
  }
}

#[cfg(feature = "async")]
pub(crate) struct AsyncBundleDataReader<R: AsyncRead + AsyncSeek + Unpin> {
  r: R,
  base_offset: u64,
  options: DataReadOptions,
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> AsyncBundleDataReader<R> {
  pub fn new_with_options(r: R, base_offset: u64, options: DataReadOptions) -> Self {
    Self {
      r,
      base_offset,
      options,
    }
  }

  pub async fn read_entry_data(&mut self, entry: &IndexEntry) -> crate::Result<Vec<u8>> {
    let chunks = entry_chunks(entry)?;
    let mut data = vec![0u8; entry.content_length() as usize];
    self
      .r
      .seek(SeekFrom::Start(self.base_offset + entry.offset()))
      .await?;
    let mut r = tokio::io::BufReader::with_capacity(READ_BUFFER, &mut self.r);
    let mut buf = Vec::new();
    for chunk in &chunks {
      async_read_chunk_bytes(
        &mut r,
        entry.compression(),
        chunk,
        &mut buf,
        chunk.of(&mut data),
        &self.options,
      )
      .await?;
    }
    Ok(data)
  }

  pub async fn read_entry_data_ranges(
    &mut self,
    entry: &IndexEntry,
    ranges: &[RangeInclusive<u64>],
  ) -> crate::Result<Vec<Vec<u8>>> {
    for range in ranges {
      check_range(entry, range)?;
    }
    let chunks = entry_chunks(entry)?;
    let mut buf = Vec::new();
    let mut decoded = vec![0u8; chunks.first().map_or(0, |x| x.decoded_len)];
    let mut parts = Vec::with_capacity(ranges.len());
    for range in ranges {
      let (start, end) = (*range.start(), *range.end());
      let covered = covered_chunks(&chunks, entry.chunk_size(), range);
      self
        .r
        .seek(SeekFrom::Start(
          self.base_offset + entry.offset() + covered[0].offset,
        ))
        .await?;
      let covered_len = covered.iter().map(|x| x.len + CHECKSUM_LEN).sum::<usize>();
      let mut r = tokio::io::BufReader::with_capacity(covered_len.min(READ_BUFFER), &mut self.r);
      let mut part = Vec::with_capacity((end - start + 1) as usize);
      for chunk in covered {
        let output = &mut decoded[..chunk.decoded_len];
        async_read_chunk_bytes(
          &mut r,
          entry.compression(),
          chunk,
          &mut buf,
          output,
          &self.options,
        )
        .await?;
        let from = start.max(chunk.start) - chunk.start;
        let to = end.min(chunk.start + chunk.decoded_len as u64 - 1) - chunk.start;
        part.extend_from_slice(&output[from as usize..=to as usize]);
      }
      parts.push(part);
    }
    Ok(parts)
  }
}

pub struct BundleReader<R: Read + Seek> {
  r: R,
  header_options: HeaderReadOptions,
  index_options: IndexReadOptions,
}

impl<R: Read + Seek> BundleReader<R> {
  pub fn new(r: R) -> Self {
    Self::new_with_options(r, Default::default(), Default::default())
  }

  pub fn new_with_options(
    r: R,
    header_options: HeaderReadOptions,
    index_options: IndexReadOptions,
  ) -> Self {
    Self {
      r,
      header_options,
      index_options,
    }
  }

  pub fn read_header(&mut self) -> crate::Result<Header> {
    let mut reader = HeaderReader::new_with_options(&mut self.r, self.header_options);
    let header = reader.read()?;
    Ok(header)
  }

  pub fn read_index(&mut self, header: Header) -> crate::Result<Index> {
    let mut reader = IndexReader::new_with_options(&mut self.r, header, self.index_options);
    let index = reader.read()?;
    Ok(index)
  }

  pub fn read_data(&mut self, header: Header) -> crate::Result<Vec<u8>> {
    self.r.seek(SeekFrom::Start(header.index_end_offset()))?;
    let mut data = vec![];
    self.r.read_to_end(&mut data)?;
    Ok(data)
  }
}

impl<R: Read + Seek> Reader<BundleDescriptor> for BundleReader<R> {
  fn read(&mut self) -> crate::Result<BundleDescriptor> {
    let header = self.read_header()?;
    let index = self.read_index(header)?;
    Ok(BundleDescriptor { header, index })
  }
}

impl<R: Read + Seek> Reader<Bundle> for BundleReader<R> {
  fn read(&mut self) -> crate::Result<Bundle> {
    let header = self.read_header()?;
    let index = self.read_index(header)?;
    let data = self.read_data(header)?;
    Ok(Bundle {
      descriptor: BundleDescriptor { header, index },
      data,
    })
  }
}

#[cfg(feature = "async")]
pub struct AsyncBundleReader<R: AsyncRead + AsyncSeek + Unpin> {
  r: R,
  header_options: HeaderReadOptions,
  index_options: IndexReadOptions,
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> AsyncBundleReader<R> {
  pub fn new(r: R) -> Self {
    Self::new_with_options(r, Default::default(), Default::default())
  }

  pub fn new_with_options(
    r: R,
    header_options: HeaderReadOptions,
    index_options: IndexReadOptions,
  ) -> Self {
    Self {
      r,
      header_options,
      index_options,
    }
  }

  pub async fn read_header(&mut self) -> crate::Result<Header> {
    let mut reader = AsyncHeaderReader::new_with_options(&mut self.r, self.header_options);
    let header = reader.read().await?;
    Ok(header)
  }

  pub async fn read_index(&mut self, header: Header) -> crate::Result<Index> {
    let mut reader = AsyncIndexReader::new_with_options(&mut self.r, header, self.index_options);
    let index = reader.read().await?;
    Ok(index)
  }

  pub async fn read_data(&mut self, header: Header) -> crate::Result<Vec<u8>> {
    self
      .r
      .seek(SeekFrom::Start(header.index_end_offset()))
      .await?;
    let mut data = vec![];
    self.r.read_to_end(&mut data).await?;
    Ok(data)
  }
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> AsyncReader<BundleDescriptor> for AsyncBundleReader<R> {
  async fn read(&mut self) -> crate::Result<BundleDescriptor> {
    let header = self.read_header().await?;
    let index = self.read_index(header).await?;
    Ok(BundleDescriptor { header, index })
  }
}

#[cfg(feature = "async")]
impl<R: AsyncRead + AsyncSeek + Unpin> AsyncReader<Bundle> for AsyncBundleReader<R> {
  async fn read(&mut self) -> crate::Result<Bundle> {
    let header = self.read_header().await?;
    let index = self.read_index(header).await?;
    let data = self.read_data(header).await?;
    Ok(Bundle {
      descriptor: BundleDescriptor { header, index },
      data,
    })
  }
}

pub struct BundleWriter<W: Write> {
  w: W,
}

impl<W: Write> BundleWriter<W> {
  pub fn new(w: W) -> Self {
    Self { w }
  }
}

impl<W: Write> Writer<Bundle> for BundleWriter<W> {
  fn write(&mut self, data: &Bundle) -> crate::Result<usize> {
    let header_len = HeaderWriter::new(&mut self.w).write(&data.descriptor.header)?;
    let index_len = IndexWriter::new(&mut self.w).write(&data.descriptor.index)?;
    let data_len = data.data.len();
    self.w.write_all(&data.data)?;
    self.w.flush()?;
    Ok(header_len + index_len + data_len)
  }
}

#[cfg(feature = "async")]
pub struct AsyncBundleWriter<W: AsyncWrite + Unpin> {
  w: W,
}

#[cfg(feature = "async")]
impl<W: AsyncWrite + Unpin> AsyncBundleWriter<W> {
  pub fn new(w: W) -> Self {
    Self { w }
  }
}

#[cfg(feature = "async")]
impl<W: AsyncWrite + Unpin> AsyncWriter<Bundle> for AsyncBundleWriter<W> {
  async fn write(&mut self, data: &Bundle) -> crate::Result<usize> {
    let header_len = AsyncHeaderWriter::new(&mut self.w)
      .write(&data.descriptor.header)
      .await?;
    let index_len = AsyncIndexWriter::new(&mut self.w)
      .write(&data.descriptor.index)
      .await?;
    let data_len = data.data.len();
    self.w.write_all(&data.data).await?;
    self.w.flush().await?;
    Ok(header_len + index_len + data_len)
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::version::Version;
  use crate::{BundleBuilderOptions, BundleEntry, ChecksumWriteOptions};
  use http::{HeaderMap, header};
  use std::io::Cursor;

  const INDEX_HTML: &str = r#"<!DOCTYPE html>
<html>
<head>
  <title>test</title>
</head>
<body>
  <h1>Hello World</h1>
</body>
</html>
"#;
  const INDEX_JS: &str = r#"console.log('Hello World');"#;

  #[test]
  fn descriptor() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/index.html",
      BundleEntry::new(
        INDEX_HTML.as_bytes(),
        Compression::Lz4,
        "text/html",
        None,
        None,
      ),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    let size = writer.write(&bundle).unwrap();
    assert_eq!(size, 166);
    let mut reader = BundleReader::new(Cursor::new(&data));
    let descriptor: BundleDescriptor = reader.read().unwrap();
    assert_eq!(descriptor.header.version(), Version::V1);
    assert_eq!(descriptor.header.index_size(), 47);

    let html = descriptor.index.get_entry("/index.html").unwrap();
    assert_eq!(html.content_type(), "text/html");
    assert_eq!(html.content_length(), INDEX_HTML.len() as u64);
    assert_eq!(html.offset(), 0);
    assert_eq!(html.len(), 94);
    assert_eq!(html.chunk_size(), crate::DEFAULT_CHUNK_SIZE);
    assert_eq!(html.chunks(), &[94]);
  }

  #[test]
  fn get_data() {
    let mut builder = Bundle::builder();
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "text/html".parse().unwrap());
    builder.insert_entry(
      "/index.html",
      BundleEntry::new(
        INDEX_HTML.as_bytes(),
        Compression::Lz4,
        "text/html",
        Some(headers),
        None,
      ),
    );
    builder.insert_entry(
      "/index.js",
      BundleEntry::new(
        INDEX_JS.as_bytes(),
        Compression::Lz4,
        "text/javascript",
        None,
        None,
      ),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    let size = writer.write(&bundle).unwrap();
    assert_eq!(size, 274);
    let mut reader = BundleReader::new(Cursor::new(&data));
    let bundle: Bundle = reader.read().unwrap();

    let html = bundle.get_data("/index.html").unwrap().unwrap();
    assert_eq!(html, INDEX_HTML.as_bytes());

    let js = bundle.get_data("/index.js").unwrap().unwrap();
    assert_eq!(js, INDEX_JS.as_bytes());

    // Not found
    assert!(bundle.get_data("/not_found.html").unwrap().is_none());
  }

  #[test]
  fn serialization_is_deterministic_regardless_of_insert_order() {
    fn serialize(pairs: &[(&str, &str)]) -> Vec<u8> {
      let mut builder = Bundle::builder();
      for (path, body) in pairs {
        builder.insert_entry(
          *path,
          BundleEntry::new(body.as_bytes(), Compression::Lz4, "text/plain", None, None),
        );
      }
      let bundle = builder.build().unwrap();
      let mut data = vec![];
      BundleWriter::new(Cursor::new(&mut data))
        .write(&bundle)
        .unwrap();
      data
    }
    let forward = serialize(&[
      ("/a.txt", "aaa"),
      ("/b.txt", "bbb"),
      ("/c.txt", "ccc"),
      ("/d.txt", "ddd"),
    ]);
    let reverse = serialize(&[
      ("/d.txt", "ddd"),
      ("/c.txt", "ccc"),
      ("/b.txt", "bbb"),
      ("/a.txt", "aaa"),
    ]);
    assert_eq!(
      forward, reverse,
      "bundle bytes must be identical regardless of insertion order"
    );

    let mut reader = BundleReader::new(Cursor::new(&forward));
    let parsed: Bundle = reader.read().unwrap();
    let mut reserialized = vec![];
    BundleWriter::new(Cursor::new(&mut reserialized))
      .write(&parsed)
      .unwrap();
    assert_eq!(
      forward, reserialized,
      "re-serializing a parsed bundle must reproduce identical bytes"
    );
  }

  /// The data section stores each entry as `[stored bytes][4-byte checksum]`, so the
  /// checksum for the entry at `path` starts right after its stored bytes.
  fn checksum_offset(bundle: &Bundle, path: &str) -> usize {
    let entry = bundle.descriptor().index().get_entry(path).unwrap();
    (entry.offset() + entry.len()) as usize
  }

  fn bundle_with_seed(seed: u32) -> Bundle {
    let options =
      BundleBuilderOptions::default().data_checksum(ChecksumWriteOptions::default().seed(seed));
    let mut builder = BundleBuilder::new_with_options(options);
    builder.insert_entry(
      "/index.html",
      BundleEntry::new(
        INDEX_HTML.as_bytes(),
        Compression::Lz4,
        "text/html",
        None,
        None,
      ),
    );
    builder.build().unwrap()
  }

  fn verifying(seed: u32) -> DataReadOptions {
    DataReadOptions::default().checksum(ChecksumReadOptions::default().verify(true).seed(seed))
  }

  #[test]
  fn get_data_verifies_checksum() {
    let bundle = bundle_with_seed(0);
    let html = bundle
      .get_data_with_options("/index.html", verifying(0))
      .unwrap();
    assert_eq!(html.unwrap(), INDEX_HTML.as_bytes());
  }

  /// The default read options verify the checksum with the default seed `0`.
  #[test]
  fn get_data_verifies_by_default() {
    let bundle = bundle_with_seed(0);
    let html = bundle.get_data("/index.html").unwrap();
    assert_eq!(html.unwrap(), INDEX_HTML.as_bytes());
  }

  #[test]
  fn get_data_verifies_checksum_with_seed() {
    let bundle = bundle_with_seed(42);
    let html = bundle
      .get_data_with_options("/index.html", verifying(42))
      .unwrap();
    assert_eq!(html.unwrap(), INDEX_HTML.as_bytes());

    // Reading with the wrong seed recomputes a different checksum.
    let err = bundle
      .get_data_with_options("/index.html", verifying(0))
      .unwrap_err();
    assert!(matches!(err, crate::Error::ChecksumMismatch));
  }

  #[test]
  fn get_data_detects_corrupted_entry() {
    let mut bundle = bundle_with_seed(0);
    // Corrupt a byte of the compressed payload, leaving its stored checksum intact.
    bundle.data[4] ^= 0xff;

    let err = bundle
      .get_data_with_options("/index.html", verifying(0))
      .unwrap_err();
    assert!(matches!(err, crate::Error::ChecksumMismatch));

    // Without verification the corruption is not reported as a checksum mismatch: it
    // either decompresses to garbage or fails inside lz4. This is why the checksum is
    // compared before decompression.
    let unverified =
      DataReadOptions::default().checksum(ChecksumReadOptions::default().verify(false));
    assert!(!matches!(
      bundle.get_data_with_options("/index.html", unverified),
      Err(crate::Error::ChecksumMismatch)
    ));
  }

  #[test]
  fn get_data_detects_corrupted_checksum() {
    let mut bundle = bundle_with_seed(0);
    let offset = checksum_offset(&bundle, "/index.html");
    bundle.data[offset] ^= 0xff;

    let err = bundle
      .get_data_with_options("/index.html", verifying(0))
      .unwrap_err();
    assert!(matches!(err, crate::Error::ChecksumMismatch));
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_get_data_verifies_checksum() {
    let bundle = bundle_with_seed(0);
    let mut raw = vec![];
    BundleWriter::new(Cursor::new(&mut raw))
      .write(&bundle)
      .unwrap();

    let mut reader = BundleReader::new(Cursor::new(&raw));
    let descriptor: BundleDescriptor = reader.read().unwrap();
    let options = verifying(0);

    let html = descriptor
      .async_get_data_with_options(Cursor::new(&raw), "/index.html", options)
      .await
      .unwrap();
    assert_eq!(html.unwrap(), INDEX_HTML.as_bytes());

    // Corrupting the on-disk payload is caught on read.
    let data_offset = descriptor.header().index_end_offset() as usize;
    let mut corrupted = raw.clone();
    corrupted[data_offset + 4] ^= 0xff;
    let err = descriptor
      .async_get_data_with_options(Cursor::new(&corrupted), "/index.html", options)
      .await
      .unwrap_err();
    assert!(matches!(err, crate::Error::ChecksumMismatch));
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_get_data() {
    let mut builder = Bundle::builder();
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "text/html".parse().unwrap());
    builder.insert_entry(
      "/index.html",
      BundleEntry::new(
        INDEX_HTML.as_bytes(),
        Compression::Lz4,
        "text/html",
        Some(headers),
        None,
      ),
    );
    builder.insert_entry(
      "/index.js",
      BundleEntry::new(
        INDEX_JS.as_bytes(),
        Compression::Lz4,
        "text/javascript",
        None,
        None,
      ),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    writer.write(&bundle).unwrap();
    let mut reader = BundleReader::new(Cursor::new(&data));
    let descriptor: BundleDescriptor = reader.read().unwrap();
    let html = descriptor
      .async_get_data(Cursor::new(&data), "/index.html")
      .await
      .unwrap();
    assert_eq!(html.unwrap(), INDEX_HTML.as_bytes());
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_stream_data() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/index.html",
      BundleEntry::new(
        INDEX_HTML.as_bytes(),
        Compression::Lz4,
        "text/html",
        None,
        Some(16),
      ),
    );
    builder.insert_entry(
      "/index.js",
      BundleEntry::new(
        INDEX_JS.as_bytes(),
        Compression::No,
        "text/javascript",
        None,
        Some(16),
      ),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    writer.write(&bundle).unwrap();
    let mut reader = BundleReader::new(Cursor::new(&data));
    let descriptor: BundleDescriptor = reader.read().unwrap();

    let mut html = descriptor
      .async_stream_data(Cursor::new(&data), "/index.html", None)
      .unwrap()
      .unwrap();
    assert_eq!(
      html.next_part().await.unwrap().unwrap(),
      INDEX_HTML.as_bytes()
    );
    assert!(html.next_part().await.unwrap().is_none());

    let mut js = descriptor
      .async_stream_data(Cursor::new(&data), "/index.js", None)
      .unwrap()
      .unwrap();
    assert_eq!(js.next_part().await.unwrap().unwrap(), INDEX_JS.as_bytes());
    assert!(js.next_part().await.unwrap().is_none());

    assert!(
      descriptor
        .async_stream_data(Cursor::new(&data), "/not_found.html", None)
        .unwrap()
        .is_none()
    );
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_stream_data_rounds_part_size_up_to_chunk() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/test.txt",
      BundleEntry::new(b"0123456789", Compression::Lz4, "text/plain", None, Some(4)),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    writer.write(&bundle).unwrap();

    let mut stream = bundle
      .descriptor()
      .async_stream_data(Cursor::new(&data), "/test.txt", None)
      .unwrap()
      .unwrap()
      .set_part_size(5);
    assert_eq!(stream.remaining(), 10);
    assert_eq!(stream.next_part().await.unwrap().unwrap(), b"01234567");
    assert_eq!(stream.remaining(), 2);
    assert_eq!(stream.next_part().await.unwrap().unwrap(), b"89");
    assert_eq!(stream.remaining(), 0);
    assert!(stream.next_part().await.unwrap().is_none());
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_stream_data_range() {
    for compression in [Compression::No, Compression::Lz4] {
      let mut builder = Bundle::builder();
      builder.insert_entry(
        "/test.txt",
        BundleEntry::new(b"0123456789", compression, "text/plain", None, Some(4)),
      );
      let bundle = builder.build().unwrap();
      let mut data = vec![];
      let mut writer = BundleWriter::new(Cursor::new(&mut data));
      writer.write(&bundle).unwrap();

      let mut stream = bundle
        .descriptor()
        .async_stream_data(Cursor::new(&data), "/test.txt", Some(5..=8))
        .unwrap()
        .unwrap()
        .set_part_size(1);
      assert_eq!(stream.remaining(), 4);
      assert_eq!(stream.next_part().await.unwrap().unwrap(), b"567");
      assert_eq!(stream.next_part().await.unwrap().unwrap(), b"8");
      assert!(stream.next_part().await.unwrap().is_none());

      let mut stream = bundle
        .descriptor()
        .async_stream_data(Cursor::new(&data), "/test.txt", Some(5..=6))
        .unwrap()
        .unwrap();
      assert_eq!(stream.next_part().await.unwrap().unwrap(), b"56");
      assert!(stream.next_part().await.unwrap().is_none());
    }
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_stream_data_rejects_out_of_bounds_range() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/test.txt",
      BundleEntry::new(b"0123456789", Compression::No, "text/plain", None, None),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    writer.write(&bundle).unwrap();

    let result =
      bundle
        .descriptor()
        .async_stream_data(Cursor::new(&data), "/test.txt", Some(0..=10));
    assert!(matches!(
      result,
      Err(crate::Error::Io(e)) if e.kind() == std::io::ErrorKind::InvalidInput
    ));
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_stream_data_empty_entry() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/empty.txt",
      BundleEntry::new(b"", Compression::Lz4, "text/plain", None, None),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    writer.write(&bundle).unwrap();

    let mut stream = bundle
      .descriptor()
      .async_stream_data(Cursor::new(&data), "/empty.txt", None)
      .unwrap()
      .unwrap();
    assert_eq!(stream.remaining(), 0);
    assert!(stream.next_part().await.unwrap().is_none());
  }

  #[cfg(feature = "async")]
  #[tokio::test]
  async fn async_stream_data_ends_at_an_error() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/test.txt",
      BundleEntry::new(
        b"012345678901",
        Compression::No,
        "text/plain",
        None,
        Some(4),
      ),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    BundleWriter::new(Cursor::new(&mut data))
      .write(&bundle)
      .unwrap();
    let second_chunk = bundle.descriptor().header().index_end_offset() as usize + 4 + CHECKSUM_LEN;
    data[second_chunk] = b'x';

    let mut stream = bundle
      .descriptor()
      .async_stream_data(Cursor::new(&data), "/test.txt", None)
      .unwrap()
      .unwrap()
      .set_part_size(4);
    assert_eq!(stream.next_part().await.unwrap().unwrap(), b"0123");
    assert!(stream.next_part().await.is_err());
    // Not the third chunk in the second's place.
    assert_eq!(stream.next_part().await.unwrap(), None);
    assert_eq!(stream.remaining(), 0);
  }

  #[tokio::test]
  async fn async_stream_data_detects_corrupted_chunk() {
    let mut builder = Bundle::builder();
    builder.insert_entry(
      "/test.txt",
      BundleEntry::new(b"01234567", Compression::No, "text/plain", None, Some(4)),
    );
    let bundle = builder.build().unwrap();
    let mut data = vec![];
    let mut writer = BundleWriter::new(Cursor::new(&mut data));
    writer.write(&bundle).unwrap();
    let second_chunk = bundle.descriptor().header().index_end_offset() as usize + 4 + CHECKSUM_LEN;
    data[second_chunk] = b'x';

    let mut stream = bundle
      .descriptor()
      .async_stream_data(Cursor::new(&data), "/test.txt", None)
      .unwrap()
      .unwrap()
      .set_part_size(4);
    assert_eq!(stream.next_part().await.unwrap().unwrap(), b"0123");
    let err = stream.next_part().await.unwrap_err();
    assert!(matches!(err, crate::Error::ChecksumMismatch));

    let unverified =
      DataReadOptions::default().checksum(ChecksumReadOptions::default().verify(false));
    let mut stream = bundle
      .descriptor()
      .async_stream_data_with_options(Cursor::new(&data), "/test.txt", None, unverified)
      .unwrap()
      .unwrap();
    assert_eq!(stream.next_part().await.unwrap().unwrap(), b"0123x567");
  }
}
