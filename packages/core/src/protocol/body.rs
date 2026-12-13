use async_trait::async_trait;
use std::borrow::Cow;
use std::fmt::Formatter;

/// The body of a protocol response, read part by part with [`Self::next`].
pub struct ResponseBody {
  stream: Box<dyn ResponseStream>,
}

#[async_trait]
pub trait ResponseStream: Send {
  /// Returns the next part of the body, or `None` once the body is finished.
  async fn next(&mut self) -> crate::Result<Option<Vec<u8>>>;

  /// Whether the body is known to be finished, so that [`Self::next`] would return `None`.
  fn is_done(&self) -> bool {
    false
  }
}

impl ResponseBody {
  /// A body read from `stream`.
  pub fn new(stream: impl ResponseStream + 'static) -> Self {
    Self {
      stream: Box::new(stream),
    }
  }

  pub fn empty() -> Self {
    Self::new(Once(None))
  }

  /// Returns the next part of the body, or `None` once the body is finished.
  pub async fn next(&mut self) -> crate::Result<Option<Vec<u8>>> {
    self.stream.next().await
  }

  /// Whether the body is known to be finished, so that [`Self::next`] would return `None`.
  pub fn is_done(&self) -> bool {
    self.stream.is_done()
  }

  /// Reads the rest of the body into memory.
  pub async fn into_bytes(mut self) -> crate::Result<Vec<u8>> {
    let mut data = Vec::new();
    while let Some(part) = self.next().await? {
      data.extend_from_slice(&part);
    }
    Ok(data)
  }
}

impl Default for ResponseBody {
  fn default() -> Self {
    Self::empty()
  }
}

impl From<Vec<u8>> for ResponseBody {
  fn from(value: Vec<u8>) -> Self {
    Self::new(Once((!value.is_empty()).then_some(value)))
  }
}

impl From<Cow<'static, [u8]>> for ResponseBody {
  fn from(value: Cow<'static, [u8]>) -> Self {
    Self::from(value.into_owned())
  }
}

impl From<&'static [u8]> for ResponseBody {
  fn from(value: &'static [u8]) -> Self {
    Self::from(value.to_vec())
  }
}

impl std::fmt::Debug for ResponseBody {
  fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
    f.write_str("ResponseBody")
  }
}

struct Once(Option<Vec<u8>>);

#[async_trait]
impl ResponseStream for Once {
  async fn next(&mut self) -> crate::Result<Option<Vec<u8>>> {
    Ok(self.0.take())
  }

  fn is_done(&self) -> bool {
    self.0.is_none()
  }
}

#[async_trait]
impl<R> ResponseStream for crate::EntryStream<R>
where
  R: tokio::io::AsyncRead + tokio::io::AsyncSeek + Unpin + Send,
{
  async fn next(&mut self) -> crate::Result<Option<Vec<u8>>> {
    self.next_part().await
  }

  fn is_done(&self) -> bool {
    self.remaining() == 0
  }
}
