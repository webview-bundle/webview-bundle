use super::{ResponseBody, ResponseStream};
use crate::protocol::uri::{UriBundleResolver, UriPathResolver};
use crate::source::{LoadedDescriptor, Source};
use async_trait::async_trait;
use http::{HeaderValue, Method, Request, Response, StatusCode, header};
use http_range::HttpRange;
use std::collections::VecDeque;
use std::fmt::Formatter;
use std::ops::RangeInclusive;
use std::sync::Arc;

/// Protocol handler for serving files from bundle sources.
///
/// `BundleProtocol` implements the `Protocol` trait to serve web resources from
/// `.wvb` bundle files stored in a `Source`. It supports:
///
/// - GET and HEAD HTTP methods
/// - HTTP Range requests for streaming large files (video, audio)
/// - Bodies streamed from the bundle file in parts instead of read into memory (see
///   [`Self::set_part_size`])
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
  part_size: usize,
  max_range_length: Option<u64>,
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
      part_size: crate::DEFAULT_STREAM_PART_SIZE,
      max_range_length: None,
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

  /// Sets the size of the parts a response body is streamed in, about (default:
  /// [`DEFAULT_STREAM_PART_SIZE`](crate::DEFAULT_STREAM_PART_SIZE), 1 MiB). A part ends at a
  /// chunk boundary of the entry, so it is rounded up to one.
  pub fn set_part_size(mut self, part_size: usize) -> Self {
    self.part_size = part_size.max(1);
    self
  }

  pub fn part_size(&self) -> usize {
    self.part_size
  }

  /// Sets the most bytes a response to a range request holds (default: no limit). A longer range
  /// is answered with its start, up to this length, as HTTP allows; a media player then requests
  /// the rest as it needs it.
  ///
  /// Set this for a webview that does not apply backpressure to a response body, such as
  /// `WKURLSchemeTask` on macOS and iOS: it buffers a body as fast as it is sent, so an
  /// unlimited range (`bytes=0-` for a large video) is held in the webview's memory as a whole.
  pub fn set_max_range_length(mut self, max_range_length: Option<u64>) -> Self {
    self.max_range_length = max_range_length.map(|x| x.max(1));
    self
  }

  pub fn max_range_length(&self) -> Option<u64> {
    self.max_range_length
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

        let adjust_end = |start: u64, end: u64| match self.max_range_length {
          // `max` is at least 1; saturating so a huge one (`u64::MAX` for "no limit") does not wrap.
          Some(max) => end.min(start.saturating_add(max - 1)),
          None => end,
        };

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
          end = adjust_end(start, end);

          resp_headers.insert(
            header::CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {start}-{end}/{len}")).unwrap(),
          );
          resp_headers.insert(header::CONTENT_LENGTH, HeaderValue::from(end + 1 - start));
          resp = resp.status(StatusCode::PARTIAL_CONTENT);

          if request.method() == Method::HEAD {
            resp.body(Vec::new().into())
          } else {
            let Some(body) = self.body(&descriptor, path, Some(start..=end)).await? else {
              return not_found();
            };
            resp.body(body)
          }
        } else {
          let ranges = ranges
            .iter()
            .filter_map(|&(start, end)| {
              // filter out unsatisfiable ranges
              //
              // this should be already taken care of by the range parsing library
              // but checking here again for extra assurance
              if start >= len || end >= len || end < start {
                None
              } else {
                Some((start, adjust_end(start, end)))
              }
            })
            .collect::<Vec<_>>();

          let boundary = random_boundary();
          let heads = ranges
            .into_iter()
            .map(|(start, end)| {
              let head = format!(
                "\r\n--{boundary}\r\n{}: {}\r\n{}: bytes {start}-{end}/{len}\r\n\r\n",
                header::CONTENT_TYPE,
                entry.content_type(),
                header::CONTENT_RANGE,
              );
              (head.into_bytes(), start..=end)
            })
            .collect::<VecDeque<_>>();
          let tail = format!("\r\n--{boundary}--\r\n").into_bytes();
          let content_length = heads
            .iter()
            .map(|(head, range)| head.len() as u64 + range.end() + 1 - range.start())
            .sum::<u64>()
            + tail.len() as u64;

          resp_headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_str(&format!("multipart/byteranges; boundary={boundary}")).unwrap(),
          );
          resp_headers.insert(header::CONTENT_LENGTH, HeaderValue::from(content_length));
          resp = resp.status(StatusCode::PARTIAL_CONTENT);

          if request.method() == Method::HEAD {
            resp.body(Vec::new().into())
          } else {
            let stream = MultipartStream {
              descriptor: descriptor.clone(),
              path: path.to_string(),
              part_size: self.part_size,
              heads,
              tail: Some(tail),
              current: None,
            };
            resp.body(with_first_part(stream).await?)
          }
        }?;
        return Ok(response);
      }

      if request.method() == Method::HEAD {
        let response = resp.body(Vec::new().into())?;
        return Ok(response);
      }

      let Some(body) = self.body(&descriptor, path, None).await? else {
        return not_found();
      };
      let response = resp.body(body)?;
      Ok(response)
    } else {
      not_found()
    }
  }

  /// The body of the entry at `path`, or of the `range` of it, streamed from the bundle file.
  async fn body(
    &self,
    descriptor: &LoadedDescriptor,
    path: &str,
    range: Option<RangeInclusive<u64>>,
  ) -> crate::Result<Option<ResponseBody>> {
    let Some(stream) = descriptor.stream_data(path, range).await? else {
      return Ok(None);
    };
    let body = with_first_part(stream.set_part_size(self.part_size)).await?;
    Ok(Some(body))
  }
}

/// Reads the first part of `stream` before the response is returned, so that an error reading it
/// (such as a checksum mismatch) is returned by `handle` rather than after the headers are sent.
async fn with_first_part(mut stream: impl ResponseStream + 'static) -> crate::Result<ResponseBody> {
  let first = stream.next().await?;
  Ok(ResponseBody::new(FirstPartStream {
    first,
    rest: stream,
  }))
}

struct FirstPartStream<S> {
  first: Option<Vec<u8>>,
  rest: S,
}

#[async_trait]
impl<S: ResponseStream> ResponseStream for FirstPartStream<S> {
  async fn next(&mut self) -> crate::Result<Option<Vec<u8>>> {
    match self.first.take() {
      Some(first) => Ok(Some(first)),
      None => self.rest.next().await,
    }
  }

  fn is_done(&self) -> bool {
    self.first.is_none() && self.rest.is_done()
  }
}

/// A `multipart/byteranges` body: each range, after its part headers, streamed from the bundle
/// file one at a time, then the closing delimiter.
struct MultipartStream {
  descriptor: Arc<LoadedDescriptor>,
  path: String,
  part_size: usize,
  /// The part headers (with the delimiter before them) and range of each part not started yet.
  heads: VecDeque<(Vec<u8>, RangeInclusive<u64>)>,
  tail: Option<Vec<u8>>,
  current: Option<crate::EntryStream<tokio::fs::File>>,
}

impl MultipartStream {
  async fn read_next(&mut self) -> crate::Result<Option<Vec<u8>>> {
    if let Some(current) = &mut self.current {
      if let Some(part) = current.next_part().await? {
        return Ok(Some(part));
      }
      self.current = None;
    }
    let Some((mut head, range)) = self.heads.pop_front() else {
      return Ok(self.tail.take());
    };
    let mut stream = self
      .descriptor
      .stream_data(&self.path, Some(range))
      .await?
      .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))?
      .set_part_size(self.part_size);
    // The part headers go out with the first part of the range, not in a call of their own.
    if let Some(part) = stream.next_part().await? {
      head.extend_from_slice(&part);
    }
    self.current = Some(stream);
    Ok(Some(head))
  }
}

#[async_trait]
impl ResponseStream for MultipartStream {
  /// The body ends at the first error, rather than going on with the ranges after it.
  async fn next(&mut self) -> crate::Result<Option<Vec<u8>>> {
    let next = self.read_next().await;
    if next.is_err() {
      self.current = None;
      self.heads.clear();
      self.tail = None;
    }
    next
  }

  fn is_done(&self) -> bool {
    self.current.as_ref().is_none_or(|x| x.remaining() == 0)
      && self.heads.is_empty()
      && self.tail.is_none()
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
    let body = resp.into_body().into_bytes().await.unwrap();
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
      assert_eq!(
        resp.into_body().into_bytes().await.unwrap(),
        &data[100..200],
        "{path}"
      );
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
    assert_eq!(
      resp.into_body().into_bytes().await.unwrap(),
      &data[MEDIA_LEN - 100..]
    );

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
  async fn max_range_length_caps_ranges() {
    let data = media();
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let protocol = media_protocol().set_max_range_length(Some(1000 * 1024));
      for (range, start, end) in [
        // An open-ended range and a range longer than the limit are answered with their start.
        ("bytes=1000-", 1000, 1000 + 1000 * 1024 - 1),
        ("bytes=0-", 0, 1000 * 1024 - 1),
        ("bytes=0-2999999", 0, 1000 * 1024 - 1),
        // A range within the limit is answered as a whole.
        ("bytes=100-199", 100, 199),
        ("bytes=-100", MEDIA_LEN - 100, MEDIA_LEN - 1),
      ] {
        let resp = protocol
          .handle(range_request("GET", path, range))
          .await
          .unwrap();
        assert_eq!(resp.status(), 206, "{path} {range}");
        assert_eq!(
          header_str(&resp, header::CONTENT_RANGE),
          Some(format!("bytes {start}-{end}/{MEDIA_LEN}").as_str()),
          "{path} {range}"
        );
        assert_eq!(
          header_str(&resp, header::CONTENT_LENGTH),
          Some((end + 1 - start).to_string().as_str()),
          "{path} {range}"
        );
        assert_eq!(
          resp.into_body().into_bytes().await.unwrap(),
          &data[start..=end],
          "{path} {range}"
        );
      }

      // A limit of `u64::MAX`, as an FFI caller may pass for "no limit", does not overflow.
      let resp = media_protocol()
        .set_max_range_length(Some(u64::MAX))
        .handle(range_request("GET", path, "bytes=1000-"))
        .await
        .unwrap();
      assert_eq!(
        header_str(&resp, header::CONTENT_RANGE),
        Some(format!("bytes 1000-{}/{MEDIA_LEN}", MEDIA_LEN - 1).as_str()),
        "{path}"
      );
      assert_eq!(
        resp.into_body().into_bytes().await.unwrap(),
        &data[1000..],
        "{path}"
      );

      // The limit is at least 1 byte.
      let protocol = media_protocol().set_max_range_length(Some(0));
      assert_eq!(protocol.max_range_length(), Some(1));
      let resp = protocol
        .handle(range_request("GET", path, "bytes=0-"))
        .await
        .unwrap();
      assert_eq!(header_str(&resp, header::CONTENT_LENGTH), Some("1"));
    }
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
    let boundary = header_str(&resp, header::CONTENT_TYPE)
      .unwrap()
      .strip_prefix("multipart/byteranges; boundary=")
      .unwrap()
      .to_string();
    let content_length: usize = header_str(&resp, header::CONTENT_LENGTH)
      .unwrap()
      .parse()
      .unwrap();
    let body = resp.into_body().into_bytes().await.unwrap();
    assert_eq!(body.len(), content_length);
    for (start, end) in [(0, 9), (2_000_000, 2_000_009)] {
      let mut part = format!(
        "\r\n--{boundary}\r\ncontent-type: video/mp4\r\ncontent-range: bytes {start}-{end}/{MEDIA_LEN}\r\n\r\n"
      )
      .into_bytes();
      part.extend_from_slice(&data[start..=end]);
      assert!(contains(&body, &part), "missing part {start}-{end}");
    }
    assert!(body.ends_with(format!("\r\n--{boundary}--\r\n").as_bytes()));
  }

  #[tokio::test]
  async fn multi_range_request_streams_each_range() {
    let data = media();
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let protocol = media_protocol()
        .set_part_size(256 * 1024)
        .set_max_range_length(Some(600 * 1024));
      let resp = protocol
        .handle(range_request("GET", path, "bytes=0-,2000000-2000009"))
        .await
        .unwrap();
      let content_length: usize = header_str(&resp, header::CONTENT_LENGTH)
        .unwrap()
        .parse()
        .unwrap();
      let mut stream = resp.into_body();
      let mut body = vec![];
      let mut parts = 0;
      while !stream.is_done() {
        parts += 1;
        body.extend(stream.next().await.unwrap().unwrap());
      }
      assert_eq!(stream.next().await.unwrap(), None);
      assert_eq!(body.len(), content_length, "{path}");
      // The capped first range in parts of 256 KiB, the second range, and the delimiter.
      assert_eq!(parts, 3 + 1 + 1, "{path}");
      assert!(contains(&body, &data[..600 * 1024]), "{path}");
      assert!(contains(&body, &data[2_000_000..=2_000_009]), "{path}");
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
    assert!(resp.body().is_done());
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
  async fn streams_every_body() {
    let data = media();
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let protocol = media_protocol();
      assert_eq!(protocol.part_size(), crate::DEFAULT_STREAM_PART_SIZE);
      assert_eq!(protocol.max_range_length(), None);

      let full = protocol.handle(get_request(path)).await.unwrap();
      assert_eq!(full.status(), 200);
      assert!(!full.body().is_done(), "{path}");
      assert_eq!(full.into_body().into_bytes().await.unwrap(), data, "{path}");

      // An open-ended range is streamed to the end of the entry.
      let open = protocol
        .handle(range_request("GET", path, "bytes=1000-"))
        .await
        .unwrap();
      assert_eq!(open.into_body().into_bytes().await.unwrap(), &data[1000..]);
    }
  }

  #[tokio::test]
  async fn body_that_fits_in_one_part_is_done_after_it() {
    let data = media();
    let part_size = crate::DEFAULT_CHUNK_SIZE as usize;
    for path in ["/video.mp4", "/video.lz4.mp4"] {
      let protocol = media_protocol().set_part_size(part_size);
      for len in [1, part_size] {
        let range = format!("bytes=0-{}", len - 1);
        let resp = protocol
          .handle(range_request("GET", path, &range))
          .await
          .unwrap();
        let mut body = resp.into_body();
        assert_eq!(
          body.next().await.unwrap().unwrap(),
          &data[..len],
          "{path} {range}"
        );
        assert!(body.is_done(), "{path} {range}");
      }

      let range = format!("bytes=0-{part_size}");
      let resp = protocol
        .handle(range_request("GET", path, &range))
        .await
        .unwrap();
      let mut stream = resp.into_body();
      assert!(!stream.is_done());
      assert_eq!(stream.next().await.unwrap().unwrap(), &data[..part_size]);
      assert!(!stream.is_done());
      assert_eq!(
        stream.next().await.unwrap().unwrap(),
        &data[part_size..=part_size]
      );
      assert!(stream.is_done(), "{path}");
      assert_eq!(stream.next().await.unwrap(), None);
    }
  }

  #[tokio::test]
  async fn streams_parts_of_the_given_size() {
    let data = media();
    for part_size in [256 * 1024, crate::DEFAULT_STREAM_PART_SIZE] {
      let protocol = media_protocol().set_part_size(part_size);
      let resp = protocol.handle(get_request("/video.mp4")).await.unwrap();
      let mut stream = resp.into_body();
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
  async fn errors_and_head_responses_have_no_body() {
    let protocol = media_protocol();
    let unsatisfiable = protocol
      .handle(range_request(
        "GET",
        "/video.mp4",
        &format!("bytes={MEDIA_LEN}-"),
      ))
      .await
      .unwrap();
    assert_eq!(unsatisfiable.status(), 416);
    assert!(unsatisfiable.body().is_done());

    let head = protocol
      .handle(range_request("HEAD", "/video.mp4", "bytes=0-"))
      .await
      .unwrap();
    assert_eq!(head.status(), 206);
    assert_eq!(
      header_str(&head, header::CONTENT_LENGTH),
      Some(MEDIA_LEN.to_string().as_str())
    );
    assert!(head.body().is_done());

    let missing = protocol
      .handle(range_request("GET", "/missing.mp4", "bytes=0-1"))
      .await
      .unwrap();
    assert_eq!(missing.status(), 404);
  }
}
