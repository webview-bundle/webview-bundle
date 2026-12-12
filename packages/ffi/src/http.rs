use std::collections::HashMap;
use std::ops::Deref;
use std::sync::Arc;
use wvb::http;
use wvb::http::HeaderMap;
use wvb::protocol::{ProtocolResponse, ResponseBody, ResponseStream};

/// HTTP request method exposed to FFI consumers.
#[derive(uniffi::Enum, Clone, Debug)]
pub enum HttpMethod {
  Get,
  Head,
  Options,
  Post,
  Put,
  Patch,
  Delete,
  Trace,
  Connect,
}

impl From<HttpMethod> for http::Method {
  fn from(method: HttpMethod) -> Self {
    match method {
      HttpMethod::Get => Self::GET,
      HttpMethod::Head => Self::HEAD,
      HttpMethod::Options => Self::OPTIONS,
      HttpMethod::Post => Self::POST,
      HttpMethod::Put => Self::PUT,
      HttpMethod::Patch => Self::PATCH,
      HttpMethod::Delete => Self::DELETE,
      HttpMethod::Trace => Self::TRACE,
      HttpMethod::Connect => Self::CONNECT,
    }
  }
}

/// Newtype wrapper for converting between `HashMap<String, String>` and
/// `http::HeaderMap`. Not exposed to FFI; used internally for conversions.
pub struct HttpHeaders(pub HashMap<String, String>);

impl Deref for HttpHeaders {
  type Target = HashMap<String, String>;
  fn deref(&self) -> &Self::Target {
    &self.0
  }
}

impl From<HashMap<String, String>> for HttpHeaders {
  fn from(value: HashMap<String, String>) -> Self {
    Self(value)
  }
}

impl TryFrom<HttpHeaders> for HeaderMap {
  type Error = crate::Error;
  fn try_from(value: HttpHeaders) -> Result<Self, Self::Error> {
    let mut headers = HeaderMap::with_capacity(value.len());
    for (n, v) in value.0 {
      let name = http::HeaderName::from_bytes(n.as_bytes())?;
      let value = http::HeaderValue::from_bytes(v.as_bytes())?;
      headers.insert(name, value);
    }
    Ok(headers)
  }
}

impl From<&HeaderMap> for HttpHeaders {
  fn from(value: &HeaderMap) -> Self {
    Self(
      value
        .iter()
        .map(|(k, v)| {
          let value = String::from_utf8_lossy(v.as_ref()).to_string();
          (k.to_string(), value)
        })
        .collect::<HashMap<_, _>>(),
    )
  }
}

/// HTTP response returned by protocol handlers.
///
/// The body comes in `chunk()`, and for a body streamed from the bundle file (one larger than the
/// protocol's stream threshold) in the parts `next()` returns after it. Use `bytes()` to read a
/// body into memory as a whole.
#[derive(uniffi::Object)]
pub struct HttpResponse {
  status: u16,
  headers: HashMap<String, String>,
  chunk: Vec<u8>,
  done: bool,
  rest: tokio::sync::Mutex<Option<Box<dyn ResponseStream>>>,
}

impl HttpResponse {
  /// Takes the first part of a streamed body along with the headers, so a small body is returned
  /// in one call.
  pub(crate) async fn new(response: ProtocolResponse) -> Result<Arc<Self>, crate::Error> {
    let (parts, body) = response.into_parts();
    let (chunk, rest) = match body {
      ResponseBody::Bytes(bytes) => (bytes.into_owned(), None),
      ResponseBody::Stream(mut stream) => match stream.next().await? {
        Some(chunk) => (chunk, Some(stream)),
        None => (Vec::new(), None),
      },
    };
    Ok(Arc::new(Self {
      status: parts.status.as_u16(),
      headers: HttpHeaders::from(&parts.headers).0,
      chunk,
      done: rest.is_none(),
      rest: tokio::sync::Mutex::new(rest),
    }))
  }
}

#[uniffi::export]
impl HttpResponse {
  /// HTTP status code.
  pub fn status(&self) -> u16 {
    self.status
  }

  /// Response headers.
  pub fn headers(&self) -> HashMap<String, String> {
    self.headers.clone()
  }

  /// The body if `is_done()`. Otherwise its first part, followed by the parts of `next()`.
  pub fn chunk(&self) -> Vec<u8> {
    self.chunk.clone()
  }

  /// Whether `chunk()` is known to hold the whole body.
  pub fn is_done(&self) -> bool {
    self.done
  }
}

#[uniffi::export]
impl HttpResponse {
  /// Like `next()`, but blocks the calling thread until the part is read instead of suspending.
  ///
  /// Use it from a thread that may block, such as the one a WebView reads a response body
  /// stream on, to avoid the cost of an async call per part.
  pub fn next_blocking(&self) -> Result<Option<Vec<u8>>, crate::Error> {
    crate::runtime::block_on(self.next())
  }
}

#[uniffi::export(async_runtime = "tokio")]
impl HttpResponse {
  /// Reads the next part of the body after `chunk()`, or `None` once the body is finished.
  pub async fn next(&self) -> Result<Option<Vec<u8>>, crate::Error> {
    let mut rest = self.rest.lock().await;
    let Some(stream) = rest.as_mut() else {
      return Ok(None);
    };
    match stream.next().await {
      Ok(Some(part)) => Ok(Some(part)),
      Ok(None) => {
        *rest = None;
        Ok(None)
      }
      Err(e) => {
        *rest = None;
        Err(e.into())
      }
    }
  }

  /// Reads the whole body into memory: `chunk()` and every part after it.
  pub async fn bytes(&self) -> Result<Vec<u8>, crate::Error> {
    let mut data = self.chunk.clone();
    if let Some(mut stream) = self.rest.lock().await.take() {
      while let Some(part) = stream.next().await? {
        data.extend_from_slice(&part);
      }
    }
    Ok(data)
  }
}

/// Builds an `http::Request` from FFI-friendly arguments.
/// Used internally by protocol handler `handle` methods.
pub(crate) fn request(
  method: HttpMethod,
  uri: String,
  headers: Option<HashMap<String, String>>,
  body: Option<Vec<u8>>,
) -> Result<http::Request<Vec<u8>>, crate::Error> {
  let mut req = http::Request::builder()
    .method(http::Method::from(method))
    .uri(&uri);
  if let Some(headers) = headers {
    for (key, value) in headers {
      req = req.header(key, value);
    }
  }
  let req = req
    .body(body.unwrap_or_default())
    .map_err(|e| crate::Error::from(wvb::Error::from(e)))?;
  Ok(req)
}
