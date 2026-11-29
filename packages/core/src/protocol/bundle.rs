use super::ResponseBody;
use crate::protocol::uri::{UriBundleResolver, UriPathResolver};
use crate::source::Source;
use async_trait::async_trait;
use http::{HeaderValue, Method, Request, Response, StatusCode, header};
use http_range::HttpRange;
use std::fmt::Formatter;
use std::ops::RangeInclusive;
use std::sync::Arc;
use tokio::io::AsyncWriteExt;

/// Protocol handler for serving files from bundle sources.
///
/// `BundleProtocol` implements the `Protocol` trait to serve web resources from
/// `.wvb` bundle files stored in a `Source`. It supports:
///
/// - GET and HEAD HTTP methods
/// - HTTP Range requests for streaming large files (video, audio)
/// - Large bodies streamed from the bundle file instead of read into memory (see [`BodyMode`])
/// - Content-Type and custom HTTP headers from bundle index
/// - Custom URI resolution for flexible URL-to-bundle mapping
///
/// # URI Format
///
/// By default, URIs are expected in the format:
///
/// ```text
/// scheme://bundle_name/path/to/file
/// ```
///
/// For example:
/// - `bundle://app/index.html` → bundle "app", file "/index.html"
/// - `app://myapp/assets/logo.png` → bundle "myapp", file "/assets/logo.png"
///
/// # Example
///
/// ```no_run
/// # #[cfg(feature = "protocol")]
/// # async {
/// use wvb::protocol::{BundleProtocol, Protocol};
/// use wvb::source::Source;
/// use std::sync::Arc;
///
/// let source = Source::builder()
///     .builtin_dir("./bundles")
///     .remote_dir("./remote")
///     .build();
///
/// let protocol = BundleProtocol::new(Arc::new(source));
///
/// // Serve index.html from "app" bundle
/// let request = http::Request::builder()
///     .uri("bundle://app/index.html")
///     .method("GET")
///     .body(vec![])
///     .unwrap();
///
/// let response = protocol.handle(request).await.unwrap();
/// # };
/// ```
///
/// # Range Requests
///
/// Supports HTTP Range headers for streaming:
///
/// ```no_run
/// # #[cfg(feature = "protocol")]
/// # async {
/// # use wvb::protocol::{BundleProtocol, Protocol};
/// # use wvb::source::Source;
/// # use std::sync::Arc;
/// # let source = Arc::new(Source::builder().build());
/// # let protocol = BundleProtocol::new(source);
/// let request = http::Request::builder()
///     .uri("bundle://app/video.mp4")
///     .header("Range", "bytes=0-1023")
///     .body(vec![])
///     .unwrap();
///
/// let response = protocol.handle(request).await.unwrap();
/// assert_eq!(response.status(), 206); // Partial Content
/// # };
/// ```
pub struct BundleProtocol {
  source: Arc<Source>,
  bundle_resolver: UriBundleResolver,
  path_resolver: UriPathResolver,
  body_mode: BodyMode,
}

/// The size above which [`BodyMode::Auto`] streams a response body by default: 1 MiB.
pub const DEFAULT_STREAM_THRESHOLD: u64 = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BodyMode {
  /// Sends a body of up to `stream_threshold` bytes in memory, and streams a larger one from the
  /// bundle file ([`ResponseBody::Stream`]) in parts of about `part_size` bytes.
  Auto {
    stream_threshold: u64,
    part_size: usize,
  },
  /// Always sends the body in bytes ([`ResponseBody::Bytes`]).
  Buffered,
}

impl Default for BodyMode {
  fn default() -> Self {
    Self::Auto {
      stream_threshold: DEFAULT_STREAM_THRESHOLD,
      part_size: crate::DEFAULT_STREAM_PART_SIZE,
    }
  }
}

impl std::fmt::Debug for BundleProtocol {
  fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
    write!(f, "BundleProtocol {{ source: {:?} }}", self.source)
  }
}

impl BundleProtocol {
  /// Creates a new `BundleProtocol` with the default URI resolver.
  ///
  /// # Arguments
  ///
  /// * `source` - Bundle source to serve files from
  ///
  /// # Example
  ///
  /// ```no_run
  /// # #[cfg(feature = "protocol")]
  /// # {
  /// use wvb::protocol::BundleProtocol;
  /// use wvb::source::Source;
  /// use std::sync::Arc;
  ///
  /// let source = Source::builder()
  ///     .builtin_dir("./bundles")
  ///     .build();
  /// let protocol = BundleProtocol::new(Arc::new(source));
  /// # }
  /// ```
  pub fn new(source: impl Into<Arc<Source>>) -> Self {
    Self {
      source: source.into(),
      bundle_resolver: UriBundleResolver::default(),
      path_resolver: UriPathResolver::default(),
      body_mode: BodyMode::default(),
    }
  }

  pub fn set_bundle_resolver(mut self, bundle_resolver: UriBundleResolver) -> Self {
    self.bundle_resolver = bundle_resolver;
    self
  }

  pub fn set_path_resolver(mut self, path_resolver: UriPathResolver) -> Self {
    self.path_resolver = path_resolver;
    self
  }

  pub fn set_body_mode(mut self, body_mode: BodyMode) -> Self {
    self.body_mode = body_mode;
    self
  }

  pub fn body_mode(&self) -> BodyMode {
    self.body_mode
  }

  /// The resolver this protocol maps a request uri to a bundle name with. Hosts that need the name
  /// *before* serving (e.g. to extract the bundle first) resolve it through this.
  ///
  /// ```
  /// # #[cfg(feature = "protocol")]
  /// # {
  /// use wvb::protocol::BundleProtocol;
  /// use wvb::source::Source;
  /// use std::sync::Arc;
  ///
  /// let protocol = BundleProtocol::new(Arc::new(Source::builder().build()));
  /// let uri = "app://my-app/index.html".parse().unwrap();
  /// assert_eq!(protocol.bundle_resolver().resolve(&uri).as_deref(), Some("my-app"));
  /// # }
  /// ```
  pub fn bundle_resolver(&self) -> &UriBundleResolver {
    &self.bundle_resolver
  }

  /// The resolver this protocol maps a request uri to a file path inside the bundle with.
  pub fn path_resolver(&self) -> &UriPathResolver {
    &self.path_resolver
  }
}

#[async_trait]
impl super::Protocol for BundleProtocol {
  #[cfg_attr(feature = "tracing", tracing::instrument(
    skip_all,
    fields(request.method = request.method().to_string(), request.uri = request.uri().to_string()),
    err(level = "error")
  ))]
  async fn handle(&self, request: Request<Vec<u8>>) -> crate::Result<super::ProtocolResponse> {
    let bundle_name = self
      .bundle_resolver
      .resolve(request.uri())
      .ok_or(crate::Error::BundleNotFound)?;
    let path = self.path_resolver.resolve(request.uri());

    #[cfg(feature = "tracing")]
    tracing::info!(bundle_name = bundle_name, path = path);

    let response = self.handle_inner(&bundle_name, &path, request).await?;

    #[cfg(feature = "tracing")]
    {
      use crate::protocol::http_ext::HttpHeadersTracingInfo;
      tracing::info!(
        response.status = response.status().as_u16(),
        response.headers = response.headers().tracing_info()
      );
    }

    Ok(response)
  }
}

impl BundleProtocol {
  async fn handle_inner(
    &self,
    bundle_name: &str,
    path: &str,
    request: Request<Vec<u8>>,
  ) -> crate::Result<super::ProtocolResponse> {
    if !(request.method() == Method::GET || request.method() == Method::HEAD) {
      let response = Response::builder()
        .status(StatusCode::METHOD_NOT_ALLOWED)
        .body(Vec::new().into())?;
      return Ok(response);
    }

    let mut resp = Response::builder();
    let descriptor = self.source.load(bundle_name).await?;

    if let Some(entry) = descriptor.index().get_entry(path) {
      let resp_headers = resp.headers_mut().unwrap();
      resp_headers.clone_from(entry.headers());
      resp_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(entry.content_type()).unwrap(),
      );
      resp_headers.insert(
        header::CONTENT_LENGTH,
        HeaderValue::from(entry.content_length()),
      );

      if let Some(range_header) = request
        .headers()
        .get(header::RANGE)
        .and_then(|x| x.to_str().map(|x| x.to_string()).ok())
      {
        resp_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
        resp_headers.insert(
          header::ACCESS_CONTROL_EXPOSE_HEADERS,
          HeaderValue::from_static("content-range"),
        );

        let len = entry.content_length();
        let not_satisfiable = || {
          Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{len}"))
            .body(Vec::new().into())
            .map_err(Into::into)
        };

        let ranges = if let Ok(ranges) = HttpRange::parse(&range_header, len) {
          ranges
            .iter()
            // map the output to spec range <start-end>, example: 0-499
            .map(|x| (x.start, x.start + x.length - 1))
            .collect::<Vec<_>>()
        } else {
          return not_satisfiable();
        };

        /// The Maximum bytes we send in one range
        const MAX_LEN: u64 = 1000 * 1024;
        let adjust_end =
          |start: u64, end: u64, len: u64| start + (end - start).min(len - start).min(MAX_LEN - 1);

        // single-part range header
        let response = if ranges.len() == 1 {
          let &(start, mut end) = ranges.first().unwrap();
          // check if a range is not satisfiable
          //
          // this should be already taken care of by the range parsing library
          // but checking here again for extra assurance
          if start >= len || end >= len || end < start {
            return not_satisfiable();
          }
          match self.body_mode {
            BodyMode::Buffered => end = adjust_end(start, end, len),
            BodyMode::Auto { .. } => {}
          }

          resp_headers.insert(
            header::CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {start}-{end}/{len}")).unwrap(),
          );
          resp_headers.insert(header::CONTENT_LENGTH, HeaderValue::from(end + 1 - start));
          resp = resp.status(StatusCode::PARTIAL_CONTENT);

          if request.method() == Method::HEAD {
            resp.body(Vec::new().into())
          } else {
            let Some(body) = self
              .body(&descriptor, path, Some(start..=end), end + 1 - start)
              .await?
            else {
              return not_found();
            };
            resp.body(body)
          }
        } else {
          let ranges = ranges
            .iter()
            .filter_map(|&(start, mut end)| {
              // filter out unsatisfiable ranges
              //
              // this should be already taken care of by the range parsing library
              // but checking here again for extra assurance
              if start >= len || end >= len || end < start {
                None
              } else {
                // adjust end byte for MAX_LEN
                end = adjust_end(start, end, len);
                Some((start, end))
              }
            })
            .collect::<Vec<_>>();

          let boundary = random_boundary();
          let boundary_sep = format!("\r\n--{boundary}\r\n");

          resp_headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_str(&format!("multipart/byteranges; boundary={boundary}")).unwrap(),
          );
          resp = resp.status(StatusCode::PARTIAL_CONTENT);

          if request.method() == Method::HEAD {
            resp.body(Vec::new().into())
          } else {
            let requested = ranges
              .iter()
              .map(|&(start, end)| start..=end)
              .collect::<Vec<_>>();
            let buf = if let Some(parts) = descriptor.get_data_ranges(path, &requested).await? {
              let mut buf = Vec::new();
              for ((start, end), part) in ranges.into_iter().zip(parts) {
                buf.write_all(boundary_sep.as_bytes()).await?;
                buf
                  .write_all(
                    format!("{}: {}\r\n", header::CONTENT_TYPE, entry.content_type()).as_bytes(),
                  )
                  .await?;
                buf
                  .write_all(
                    format!("{}: bytes {start}-{end}/{len}\r\n", header::CONTENT_RANGE).as_bytes(),
                  )
                  .await?;
                buf.write_all("\r\n".as_bytes()).await?;

                buf.extend_from_slice(&part);
              }
              buf.write_all(boundary_sep.as_bytes()).await?;
              buf
            } else {
              return not_found();
            };
            resp.body(buf.into())
          }
        }?;
        return Ok(response);
      }

      if request.method() == Method::HEAD {
        let response = resp.body(Vec::new().into())?;
        return Ok(response);
      }

      let Some(body) = self
        .body(&descriptor, path, None, entry.content_length())
        .await?
      else {
        return not_found();
      };
      let response = resp.body(body)?;
      Ok(response)
    } else {
      not_found()
    }
  }

  /// The body of the entry at `path`, or of the `range` of it, `len` bytes long: streamed when
  /// it is larger than the [`BodyMode::Auto`] threshold, in memory otherwise.
  async fn body(
    &self,
    descriptor: &crate::source::LoadedDescriptor,
    path: &str,
    range: Option<RangeInclusive<u64>>,
    len: u64,
  ) -> crate::Result<Option<ResponseBody>> {
    let stream_part_size = match self.body_mode {
      BodyMode::Auto {
        stream_threshold,
        part_size,
      } => (len > stream_threshold).then_some(part_size),
      BodyMode::Buffered => None,
    };
    if let Some(part_size) = stream_part_size {
      let stream = descriptor.stream_data(path, range).await?;
      return Ok(stream.map(|x| ResponseBody::Stream(Box::new(x.set_part_size(part_size)))));
    }
    let data = match range {
      Some(range) => descriptor
        .get_data_ranges(path, &[range])
        .await?
        .map(|mut x| x.remove(0)),
      None => descriptor.get_data(path).await?,
    };
    Ok(data.map(ResponseBody::from))
  }
}

fn not_found() -> crate::Result<super::ProtocolResponse> {
  let resp = Response::builder()
    .status(StatusCode::NOT_FOUND)
    .body(Vec::new().into())?;
  Ok(resp)
}

fn random_boundary() -> String {
  let mut values = [0_u8; 30];
  getrandom::fill(&mut values).expect("failed to get random bytes");
  values[..]
    .iter()
    .map(|&val| format!("{val:x}"))
    .fold(String::new(), |mut acc, x| {
      acc.push_str(x.as_str());
      acc
    })
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::protocol::Protocol;
  use crate::testing::{Fixtures, TestingBundle, TestingSourceBuilder};
  use crate::{BundleEntry, Compression};

  #[tokio::test]
  async fn smoke() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/index.html")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/not_found.html")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 404);
    let mut handlers = vec![];
    for _ in 1..100 {
      let p = protocol.clone();
      let handle = tokio::spawn(async move {
        p.handle(
          Request::builder()
            .uri("https://app.wvb/index.html")
            .method("GET")
            .body(vec![])
            .unwrap(),
        )
        .await
      });
      handlers.push(handle);
    }
    for h in handlers {
      let resp = h.await.unwrap().unwrap();
      assert_eq!(resp.status(), 200);
    }
  }

  #[tokio::test]
  async fn resolve_index_html() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
  }

  #[tokio::test]
  async fn content_type() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/chunks/framework-98177fb2e8834792.js")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(
      resp.headers().get(header::CONTENT_TYPE).unwrap(),
      HeaderValue::from_static("text/javascript")
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/css/fbfc89e8c66c1961.css")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(
      resp.headers().get(header::CONTENT_TYPE).unwrap(),
      HeaderValue::from_static("text/css")
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/media/build.583ad785.png")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(
      resp.headers().get(header::CONTENT_TYPE).unwrap(),
      HeaderValue::from_static("image/png")
    );
  }

  #[tokio::test]
  async fn content_length() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/chunks/framework-98177fb2e8834792.js")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(
      resp.headers().get(header::CONTENT_LENGTH).unwrap(),
      HeaderValue::from_static("139833")
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/css/fbfc89e8c66c1961.css")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(
      resp.headers().get(header::CONTENT_LENGTH).unwrap(),
      HeaderValue::from_static("13926")
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/media/build.583ad785.png")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(
      resp.headers().get(header::CONTENT_LENGTH).unwrap(),
      HeaderValue::from_static("475918")
    );
  }

  #[tokio::test]
  async fn not_found() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/path/does/not/exists")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 404);
  }

  #[tokio::test]
  async fn bundle_not_found() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let err = protocol
      .handle(
        Request::builder()
          .uri("https://not_exsits_bundle.wvb")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap_err();
    assert!(matches!(err, crate::Error::BundleNotFound));
  }

  #[tokio::test]
  async fn head_request() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/_next/static/chunks/framework-98177fb2e8834792.js")
          .method("HEAD")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(
      resp.headers().get(header::CONTENT_TYPE).unwrap(),
      HeaderValue::from_static("text/javascript")
    );
  }

  #[tokio::test]
  async fn partial_request() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/build.png")
          .method("GET")
          .header(header::RANGE, "bytes=0-100")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    assert_eq!(resp.headers().get(header::ACCEPT_RANGES).unwrap(), "bytes");
    assert_eq!(
      resp.headers().get(header::CONTENT_RANGE).unwrap(),
      "bytes 0-100/475918"
    );
    assert_eq!(resp.headers().get(header::CONTENT_LENGTH).unwrap(), "101");
    let body = resp.body().as_bytes().unwrap().to_vec();
    assert_eq!(
      body,
      vec![
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 5, 192, 0, 0, 2, 244,
        8, 6, 0, 0, 0, 43, 255, 148, 215, 0, 0, 12, 107, 105, 67, 67, 80, 73, 67, 67, 32, 80, 114,
        111, 102, 105, 108, 101, 0, 0, 72, 137, 149, 87, 7, 88, 83, 201, 22, 158, 91, 146, 144,
        144, 208, 2, 8, 72, 9, 189, 35, 82, 3, 72, 9, 161, 5, 144, 94, 4, 27, 33, 9, 36, 148, 24,
        19, 130, 138, 189, 44, 42, 184, 118, 17, 197, 138
      ]
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/build.png")
          .method("GET")
          .header(header::RANGE, "bytes=0-100,200-500")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    assert_eq!(resp.headers().get(header::ACCEPT_RANGES).unwrap(), "bytes");
    assert!(
      resp
        .headers()
        .get(header::CONTENT_TYPE)
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("multipart/byteranges; boundary=")
    );
  }

  #[tokio::test]
  async fn not_allowed() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(BundleProtocol::new(source.clone()));
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/build.png")
          .method("POST")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 405);
  }

  #[tokio::test]
  async fn with_bundle_resolver_custom() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(
      BundleProtocol::new(source.clone())
        .set_bundle_resolver(UriBundleResolver::custom(|_| Some("app".to_owned()))),
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://not-the-bundle-name/index.html")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
  }

  #[tokio::test]
  async fn with_bundle_resolver_pathname() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(
      BundleProtocol::new(source.clone())
        .set_bundle_resolver(UriBundleResolver::pathname(Some(0)))
        .set_path_resolver(UriPathResolver::custom(|_| "/index.html".to_owned())),
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://cdn.example.com/app/whatever")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
  }

  #[tokio::test]
  async fn with_path_resolver_exact() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol =
      Arc::new(BundleProtocol::new(source.clone()).set_path_resolver(UriPathResolver::exact()));
    let served_as_is = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/index.html")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(served_as_is.status(), 200);
    let no_index_rewrite = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(no_index_rewrite.status(), 404);
  }

  #[tokio::test]
  async fn with_path_resolver_html_extension() {
    let fixture = Fixtures::bundles();
    let source = Arc::new(
      Source::builder()
        .builtin_dir(fixture.get_path("builtin"))
        .remote_dir(fixture.get_path("remote"))
        .build(),
    );
    let protocol = Arc::new(
      BundleProtocol::new(source.clone()).set_path_resolver(UriPathResolver::html_extension()),
    );
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/index")
          .method("GET")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
  }

  const MEDIA_LEN: usize = 3_000_000;

  fn media() -> Vec<u8> {
    (0..MEDIA_LEN).map(|i| (i * 31 % 251) as u8).collect()
  }

  /// Serves `media()` from `/video.mp4` stored without compression, and from `/video.lz4.mp4`
  /// stored with lz4.
  fn media_protocol() -> BundleProtocol {
    let data = media();
    let mut bundle = TestingBundle::new("app", "1.0.0");
    bundle.add_entry(
      "/video.mp4",
      BundleEntry::new(&data, Compression::No, "video/mp4", None, None),
    );
    bundle.add_entry(
      "/video.lz4.mp4",
      BundleEntry::new(&data, Compression::Lz4, "video/mp4", None, None),
    );
    let mut builder = TestingSourceBuilder::new();
    builder.add_builtin_bundle(bundle);
    BundleProtocol::new(Arc::new(builder.build().unwrap()))
  }

  fn range_request(method: &str, path: &str, range: &str) -> Request<Vec<u8>> {
    Request::builder()
      .uri(format!("https://app.wvb{path}"))
      .method(method)
      .header(header::RANGE, range)
      .body(vec![])
      .unwrap()
  }

  fn header_str<B>(resp: &Response<B>, name: header::HeaderName) -> Option<&str> {
    resp.headers().get(name).map(|x| x.to_str().unwrap())
  }

  fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|x| x == needle)
  }

  #[tokio::test]
  async fn range_request_on_uncompressed_entry() {
    let protocol = media_protocol();
    let data = media();
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let resp = protocol
        .handle(range_request("GET", path, "bytes=100-199"))
        .await
        .unwrap();
      assert_eq!(resp.status(), 206, "{path}");
      assert_eq!(
        header_str(&resp, header::CONTENT_RANGE),
        Some(format!("bytes 100-199/{MEDIA_LEN}").as_str())
      );
      assert_eq!(header_str(&resp, header::CONTENT_LENGTH), Some("100"));
      assert_eq!(resp.body().as_bytes().unwrap(), &data[100..200], "{path}");
    }
  }

  #[tokio::test]
  async fn range_request_on_uncompressed_entry_suffix_and_open_ended() {
    let protocol = media_protocol();
    let data = media();

    let resp = protocol
      .handle(range_request("GET", "/video.mp4", "bytes=-100"))
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    assert_eq!(resp.body().as_bytes().unwrap(), &data[MEDIA_LEN - 100..]);

    // An open-ended range is answered with the whole rest of the entry.
    let resp = protocol
      .handle(range_request("GET", "/video.mp4", "bytes=1000-"))
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    assert_eq!(
      header_str(&resp, header::CONTENT_RANGE),
      Some(format!("bytes 1000-{}/{MEDIA_LEN}", MEDIA_LEN - 1).as_str())
    );
    assert_eq!(
      header_str(&resp, header::CONTENT_LENGTH),
      Some((MEDIA_LEN - 1000).to_string().as_str())
    );
    assert_eq!(resp.into_body().into_bytes().await.unwrap(), &data[1000..]);
  }

  #[tokio::test]
  async fn buffered_mode_caps_open_ended_ranges() {
    let protocol = media_protocol().set_body_mode(BodyMode::Buffered);
    let data = media();
    let resp = protocol
      .handle(range_request("GET", "/video.mp4", "bytes=1000-"))
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    let end = 1000 + 1000 * 1024 - 1;
    assert_eq!(
      header_str(&resp, header::CONTENT_RANGE),
      Some(format!("bytes 1000-{end}/{MEDIA_LEN}").as_str())
    );
    assert_eq!(resp.body().as_bytes().unwrap(), &data[1000..=end]);
  }

  #[tokio::test]
  async fn multi_range_request_on_uncompressed_entry() {
    let protocol = media_protocol();
    let data = media();
    let resp = protocol
      .handle(range_request(
        "GET",
        "/video.mp4",
        "bytes=0-9,2000000-2000009",
      ))
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    assert!(
      header_str(&resp, header::CONTENT_TYPE)
        .unwrap()
        .starts_with("multipart/byteranges; boundary=")
    );
    let body = resp.body().as_bytes().unwrap();
    for (start, end) in [(0, 9), (2_000_000, 2_000_009)] {
      let mut part = format!("content-range: bytes {start}-{end}/{MEDIA_LEN}\r\n\r\n").into_bytes();
      part.extend_from_slice(&data[start..=end]);
      assert!(contains(body, &part), "missing part {start}-{end}");
    }
  }

  #[tokio::test]
  async fn range_request_on_uncompressed_entry_not_satisfiable() {
    let protocol = media_protocol();
    let resp = protocol
      .handle(range_request(
        "GET",
        "/video.mp4",
        &format!("bytes={MEDIA_LEN}-"),
      ))
      .await
      .unwrap();
    assert_eq!(resp.status(), 416);
    assert_eq!(
      header_str(&resp, header::CONTENT_RANGE),
      Some(format!("bytes */{MEDIA_LEN}").as_str())
    );
  }

  #[tokio::test]
  async fn head_range_request_on_uncompressed_entry() {
    let protocol = media_protocol();
    let resp = protocol
      .handle(range_request("HEAD", "/video.mp4", "bytes=100-199"))
      .await
      .unwrap();
    assert_eq!(resp.status(), 206);
    assert_eq!(header_str(&resp, header::CONTENT_LENGTH), Some("100"));
    assert!(resp.body().as_bytes().unwrap().is_empty());
  }

  #[tokio::test]
  async fn get_uncompressed_entry_without_range() {
    let protocol = media_protocol();
    let resp = protocol
      .handle(
        Request::builder()
          .uri("https://app.wvb/video.mp4")
          .body(vec![])
          .unwrap(),
      )
      .await
      .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(
      header_str(&resp, header::CONTENT_LENGTH),
      Some(MEDIA_LEN.to_string().as_str())
    );
    assert_eq!(resp.into_body().into_bytes().await.unwrap(), media());
  }

  fn get_request(path: &str) -> Request<Vec<u8>> {
    Request::builder()
      .uri(format!("https://app.wvb{path}"))
      .body(vec![])
      .unwrap()
  }

  #[tokio::test]
  async fn auto_mode_streams_bodies_above_the_threshold() {
    let data = media();
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let protocol = media_protocol();
      assert_eq!(protocol.body_mode(), BodyMode::default());

      let full = protocol.handle(get_request(path)).await.unwrap();
      assert_eq!(full.status(), 200);
      assert!(full.body().is_stream(), "{path}");
      assert_eq!(full.into_body().into_bytes().await.unwrap(), data, "{path}");

      let small = protocol
        .handle(range_request("GET", path, "bytes=2000000-2000099"))
        .await
        .unwrap();
      assert_eq!(
        small.body().as_bytes().unwrap(),
        &data[2_000_000..2_000_100],
        "{path}"
      );

      let open = protocol
        .handle(range_request("GET", path, "bytes=1000-"))
        .await
        .unwrap();
      assert!(open.body().is_stream(), "{path}");
      assert_eq!(open.into_body().into_bytes().await.unwrap(), &data[1000..]);

      // The threshold is the largest body sent in memory.
      let protocol = media_protocol().set_body_mode(BodyMode::Auto {
        stream_threshold: 100,
        part_size: crate::DEFAULT_STREAM_PART_SIZE,
      });
      for (range, stream) in [("bytes=0-99", false), ("bytes=0-100", true)] {
        let resp = protocol
          .handle(range_request("GET", path, range))
          .await
          .unwrap();
        assert_eq!(resp.body().is_stream(), stream, "{path} {range}");
      }
    }
  }

  #[tokio::test]
  async fn auto_mode_streams_parts_of_the_given_size() {
    let data = media();
    for part_size in [256 * 1024, crate::DEFAULT_STREAM_PART_SIZE] {
      let protocol = media_protocol().set_body_mode(BodyMode::Auto {
        stream_threshold: DEFAULT_STREAM_THRESHOLD,
        part_size,
      });
      let resp = protocol.handle(get_request("/video.mp4")).await.unwrap();
      let ResponseBody::Stream(mut stream) = resp.into_body() else {
        panic!("expected a stream");
      };
      let mut read = vec![];
      while let Some(part) = stream.next().await.unwrap() {
        assert!(part.len() <= part_size, "part of {} bytes", part.len());
        if read.len() + part.len() < data.len() {
          assert_eq!(part.len(), part_size);
        }
        read.extend(part);
      }
      assert_eq!(read, data);
    }
  }

  #[tokio::test]
  async fn buffered_mode_never_streams() {
    let protocol = media_protocol().set_body_mode(BodyMode::Buffered);
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let full = protocol.handle(get_request(path)).await.unwrap();
      assert_eq!(
        full.body().as_bytes().unwrap(),
        media().as_slice(),
        "{path}"
      );
    }
  }

  #[tokio::test]
  async fn multiple_ranges_and_errors_are_sent_in_memory() {
    let protocol = media_protocol();
    let multi = protocol
      .handle(range_request("GET", "/video.mp4", "bytes=0-9,100-109"))
      .await
      .unwrap();
    assert_eq!(multi.status(), 206);
    assert!(!multi.body().is_stream());
    assert!(
      header_str(&multi, header::CONTENT_TYPE)
        .unwrap()
        .starts_with("multipart/byteranges")
    );

    let unsatisfiable = protocol
      .handle(range_request(
        "GET",
        "/video.mp4",
        &format!("bytes={MEDIA_LEN}-"),
      ))
      .await
      .unwrap();
    assert_eq!(unsatisfiable.status(), 416);
    assert!(!unsatisfiable.body().is_stream());

    let head = protocol
      .handle(range_request("HEAD", "/video.mp4", "bytes=0-"))
      .await
      .unwrap();
    assert_eq!(head.status(), 206);
    assert_eq!(
      header_str(&head, header::CONTENT_LENGTH),
      Some(MEDIA_LEN.to_string().as_str())
    );
    assert!(head.body().as_bytes().unwrap().is_empty());

    let missing = protocol
      .handle(range_request("GET", "/missing.mp4", "bytes=0-1"))
      .await
      .unwrap();
    assert_eq!(missing.status(), 404);
  }
}
