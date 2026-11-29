use async_trait::async_trait;
use std::borrow::Cow;
use std::fmt::Formatter;

pub enum ResponseBody {
  Bytes(Cow<'static, [u8]>),
  Stream(Box<dyn ResponseStream>),
}

#[async_trait]
pub trait ResponseStream: Send {
  /// Returns the next part of the body, or `None` once the body is finished.
  async fn next(&mut self) -> crate::Result<Option<Vec<u8>>>;
}

impl ResponseBody {
  pub fn empty() -> Self {
    Self::Bytes(Cow::Borrowed(&[]))
  }

  pub fn as_bytes(&self) -> Option<&[u8]> {
    match self {
      Self::Bytes(bytes) => Some(bytes),
      Self::Stream(_) => None,
    }
  }

  pub fn is_stream(&self) -> bool {
    matches!(self, Self::Stream(_))
  }

  pub async fn into_bytes(self) -> crate::Result<Vec<u8>> {
    match self {
      Self::Bytes(bytes) => Ok(bytes.into_owned()),
      Self::Stream(mut stream) => {
        let mut data = Vec::new();
        while let Some(part) = stream.next().await? {
          data.extend_from_slice(&part);
        }
        Ok(data)
      }
    }
  }
}

impl Default for ResponseBody {
  fn default() -> Self {
    Self::empty()
  }
}

impl From<Vec<u8>> for ResponseBody {
  fn from(value: Vec<u8>) -> Self {
    Self::Bytes(Cow::Owned(value))
  }
}

impl From<Cow<'static, [u8]>> for ResponseBody {
  fn from(value: Cow<'static, [u8]>) -> Self {
    Self::Bytes(value)
  }
}

impl From<&'static [u8]> for ResponseBody {
  fn from(value: &'static [u8]) -> Self {
    Self::Bytes(Cow::Borrowed(value))
  }
}

impl std::fmt::Debug for ResponseBody {
  fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
    match self {
      Self::Bytes(bytes) => write!(f, "ResponseBody::Bytes({} bytes)", bytes.len()),
      Self::Stream(_) => f.write_str("ResponseBody::Stream"),
    }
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
}
