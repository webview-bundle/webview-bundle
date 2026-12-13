use napi::bindgen_prelude::Buffer;
use napi_derive::napi;
use std::collections::HashMap;
use std::ops::Deref;
use wvb::http;
use wvb::http::HeaderMap;
use wvb::protocol::{ProtocolResponse, ResponseBody};

#[napi(string_enum = "lowercase")]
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

/// HTTP response returned by a protocol handler.
///
/// The body comes in `chunk`, and unless `done`, in the parts `next()` returns after it (a body
/// larger than the protocol's part size). Use `bytes()` to read a body into memory as a whole.
///
/// @example
/// ```typescript
/// const response = await protocol.handle('get', 'bundle://app/video.mp4');
/// sink.write(response.chunk);
/// if (!response.done) {
///   for (let part = await response.next(); part != null; part = await response.next()) {
///     sink.write(part);
///   }
/// }
/// ```
#[napi]
pub struct HttpResponse {
  status: u16,
  headers: HashMap<String, String>,
  chunk: Vec<u8>,
  done: bool,
  rest: tokio::sync::Mutex<Option<ResponseBody>>,
}

impl HttpResponse {
  pub(crate) async fn new(response: ProtocolResponse) -> Result<Self, wvb::Error> {
    let (parts, mut body) = response.into_parts();
    let chunk = body.next().await?.unwrap_or_default();
    let rest = (!body.is_done()).then_some(body);
    Ok(Self {
      status: parts.status.as_u16(),
      headers: HttpHeaders::from(&parts.headers).0,
      chunk,
      done: rest.is_none(),
      rest: tokio::sync::Mutex::new(rest),
    })
  }
}

#[napi]
impl HttpResponse {
  /// HTTP status code.
  #[napi(getter)]
  pub fn status(&self) -> u16 {
    self.status
  }

  /// Response headers.
  #[napi(getter)]
  pub fn headers(&self) -> HashMap<String, String> {
    self.headers.clone()
  }

  #[napi(getter)]
  pub fn chunk(&self) -> Buffer {
    Buffer::from(self.chunk.clone())
  }

  #[napi(getter)]
  pub fn done(&self) -> bool {
    self.done
  }

  #[napi]
  pub async fn next(&self) -> crate::Outcome<Option<Buffer>> {
    crate::Outcome::from_future(async {
      let mut rest = self.rest.lock().await;
      let Some(stream) = rest.as_mut() else {
        return Ok(None);
      };
      match stream.next().await {
        Ok(Some(part)) => {
          // Release the stream (and its file) with the last part.
          if stream.is_done() {
            *rest = None;
          }
          Ok(Some(Buffer::from(part)))
        }
        Ok(None) => {
          *rest = None;
          Ok(None)
        }
        Err(e) => {
          *rest = None;
          Err(crate::Error::Core(e))
        }
      }
    })
    .await
  }

  #[napi]
  pub async fn bytes(&self) -> crate::Outcome<Buffer> {
    crate::Outcome::from_future(async {
      let mut data = self.chunk.clone();
      let mut rest = self.rest.lock().await;
      if let Some(stream) = rest.take() {
        let mut stream = stream;
        while let Some(part) = stream.next().await.map_err(crate::Error::Core)? {
          data.extend_from_slice(&part);
        }
      }
      Ok(Buffer::from(data))
    })
    .await
  }

  #[napi]
  pub async fn close(&self) {
    self.rest.lock().await.take();
  }
}

pub(crate) fn request(
  method: HttpMethod,
  uri: String,
  headers: Option<HashMap<String, String>>,
  body: Option<Buffer>,
) -> crate::Result<http::Request<Vec<u8>>> {
  let mut req = http::Request::builder()
    .method(http::Method::from(method))
    .uri(&uri);
  if let Some(headers) = headers {
    for (key, value) in headers {
      req = req.header(key, value);
    }
  }
  let req = req
    .body(body.map(|body| body.to_vec()).unwrap_or_default())
    .map_err(|e| crate::Error::Core(wvb::Error::from(e)))?;
  Ok(req)
}
