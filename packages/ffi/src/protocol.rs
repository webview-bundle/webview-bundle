use crate::http::{HttpMethod, HttpResponse, request};
use crate::source::Source;
use std::collections::HashMap;
use std::sync::Arc;
use wvb::protocol;
use wvb::protocol::Protocol;

/// Which hostname segment is used as the bundle name.
#[derive(uniffi::Enum, Clone, Debug)]
pub enum HostnameSegment {
  /// First segment. (e.g. `app.mydomain.com` -> `app`)
  First,
  /// Full hostname. (e.g. `app.wvb` -> `app.wvb`)
  Full,
  /// Strip the last segment. (e.g. `a.b.wvb` -> `a.b`)
  StripSuffix,
  /// The nth segment, 0-based.
  Nth { index: u32 },
}

impl From<HostnameSegment> for protocol::HostnameSegment {
  fn from(v: HostnameSegment) -> Self {
    match v {
      HostnameSegment::First => Self::First,
      HostnameSegment::Full => Self::Full,
      HostnameSegment::StripSuffix => Self::StripSuffix,
      HostnameSegment::Nth { index } => Self::Nth(index as usize),
    }
  }
}

/// How the bundle name is resolved from the request uri.
#[derive(uniffi::Enum, Clone, Debug)]
pub enum BundleResolver {
  /// From the uri hostname.
  ///
  /// - `segment`: which part of the host to use (default: [`HostnameSegment::First`]).
  /// - `allow_wvb_suffix_only`: only resolve hosts ending in `.wvb` (default: false).
  Hostname {
    segment: Option<HostnameSegment>,
    allow_wvb_suffix_only: Option<bool>,
  },
  /// From the uri pathname.
  ///
  /// - `segment_index`: 0-based over non-empty path segments (default: 0).
  ///   e.g. `app://_/my-app/index.html` with index 0 -> bundle `my-app`.
  Pathname { segment_index: Option<u32> },
}

impl From<BundleResolver> for protocol::UriBundleResolver {
  fn from(v: BundleResolver) -> Self {
    match v {
      BundleResolver::Hostname {
        segment,
        allow_wvb_suffix_only,
      } => Self::hostname(segment.map(Into::into), allow_wvb_suffix_only),
      BundleResolver::Pathname { segment_index } => {
        Self::pathname(segment_index.map(|x| x as usize))
      }
    }
  }
}

/// How the file path in the bundle is resolved from the request uri.
#[derive(uniffi::Enum, Clone, Debug)]
pub enum PathResolver {
  /// Use the uri path as-is (only percent-decoded).
  Exact,
  /// Directory index: `/` -> `/index.html` and `/about` -> `/about/index.html`.
  DirectoryIndex,
  /// `.html` extension: `/` -> `/index.html` and `/about` -> `/about.html`.
  HtmlExtension,
}

impl From<PathResolver> for protocol::UriPathResolver {
  fn from(v: PathResolver) -> Self {
    match v {
      PathResolver::Exact => Self::exact(),
      PathResolver::DirectoryIndex => Self::directory_index(),
      PathResolver::HtmlExtension => Self::html_extension(),
    }
  }
}

/// How a [`BundleProtocolHandler`] resolves the request uri.
///
/// Defaults to the first hostname segment as the bundle name, and a directory-index path
/// (`/about` -> `/about/index.html`).
#[derive(uniffi::Record, Clone, Debug, Default)]
pub struct BundleProtocolOptions {
  #[uniffi(default = None)]
  pub bundle_resolver: Option<BundleResolver>,
  #[uniffi(default = None)]
  pub path_resolver: Option<PathResolver>,
  /// The size of the parts a response body is read in, about (default: 1 MiB).
  ///
  /// A body that fits in one part is sent whole, with `HttpResponse.is_done()`; a larger one is
  /// streamed, one part per `HttpResponse.next()` call. A larger part size makes fewer calls,
  /// holding more of the body in memory at once.
  #[uniffi(default = None)]
  pub part_size: Option<u64>,
  /// The most bytes a response to a range request holds (default: no limit). A longer range is
  /// answered with its start, up to this length, and a media player requests the rest as it
  /// needs it.
  ///
  /// Set this for a webview that buffers a response body as fast as it is sent, such as
  /// `WKURLSchemeTask` on iOS: without a limit, a range of a whole large video is held in the
  /// webview's memory.
  #[uniffi(default = None)]
  pub max_range_length: Option<u64>,
}

/// Handles HTTP-like requests by serving bundle entries from a [`Source`].
///
/// By default the host portion of the URI identifies the bundle by name
/// (e.g. `https://app.wvb/index.html` → bundle `"app"`, path `"/index.html"`);
/// pass [`BundleProtocolOptions`] to resolve the bundle name or the path differently.
/// Returns 200 with the entry body, 404 when the path is not found, or
/// 200 with an empty body for HEAD requests.
#[derive(uniffi::Object)]
pub struct BundleProtocolHandler {
  inner: Arc<protocol::BundleProtocol>,
}

#[uniffi::export]
impl BundleProtocolHandler {
  #[uniffi::constructor(default(options = None))]
  pub fn new(
    source: Arc<Source>,
    options: Option<BundleProtocolOptions>,
  ) -> Arc<BundleProtocolHandler> {
    let mut inner = protocol::BundleProtocol::new(source.inner.clone());
    if let Some(options) = options {
      if let Some(bundle_resolver) = options.bundle_resolver {
        inner = inner.set_bundle_resolver(bundle_resolver.into());
      }
      if let Some(path_resolver) = options.path_resolver {
        inner = inner.set_path_resolver(path_resolver.into());
      }
      if let Some(part_size) = options.part_size {
        inner = inner.set_part_size(usize::try_from(part_size).unwrap_or(usize::MAX));
      }
      inner = inner.set_max_range_length(options.max_range_length);
    }
    Arc::new(BundleProtocolHandler {
      inner: Arc::new(inner),
    })
  }
}

#[uniffi::export(async_runtime = "tokio")]
impl BundleProtocolHandler {
  /// Serves the request from the bundle. `body` is accepted but unused: only GET/HEAD are served.
  #[uniffi::method(default(headers = None, body = None))]
  pub async fn handle(
    &self,
    method: HttpMethod,
    uri: String,
    headers: Option<HashMap<String, String>>,
    body: Option<Vec<u8>>,
  ) -> Result<Arc<HttpResponse>, crate::Error> {
    let req = request(method, uri, headers, body)?;
    let resp = self.inner.handle(req).await?;
    HttpResponse::new(resp).await
  }
}

/// Resolves the proxy target for a request uri, e.g. `http://localhost:3000`.
///
/// The path and query of the request are appended to the returned target. Return `null` to
/// not proxy the request; the handler then fails with `CannotResolveProxyServer`.
#[uniffi::export(with_foreign)]
#[async_trait::async_trait]
pub trait ProxyResolver: Send + Sync {
  async fn resolve(&self, uri: String) -> Option<String>;
}

/// Proxies HTTP-like requests to another HTTP server (typically a local dev server).
///
/// The target is resolved per request — either from a static host mapping
/// (e.g. `{"myapp": "http://localhost:8080"}`, keyed by uri host) or by a custom
/// [`ProxyResolver`]. A request whose target cannot be resolved fails with an error.
#[derive(uniffi::Object)]
pub struct ProxyProtocolHandler {
  inner: Arc<protocol::ProxyProtocol>,
}

#[uniffi::export]
impl ProxyProtocolHandler {
  /// Proxy by a static host mapping, keyed by the uri host.
  #[uniffi::constructor]
  pub fn new(hosts: HashMap<String, String>) -> Arc<ProxyProtocolHandler> {
    let resolver = protocol::ProxyResolver::host_mapping(hosts);
    Arc::new(ProxyProtocolHandler {
      inner: Arc::new(protocol::ProxyProtocol::new(resolver)),
    })
  }

  /// Proxy by a custom resolver.
  #[uniffi::constructor(name = "custom")]
  pub fn custom(resolver: Arc<dyn ProxyResolver>) -> Arc<ProxyProtocolHandler> {
    let resolver = protocol::ProxyResolver::custom(move |uri| {
      let uri = uri.to_string();
      let resolver = resolver.clone();
      async move { Ok(resolver.resolve(uri).await) }
    });
    Arc::new(ProxyProtocolHandler {
      inner: Arc::new(protocol::ProxyProtocol::new(resolver)),
    })
  }
}

#[uniffi::export(async_runtime = "tokio")]
impl ProxyProtocolHandler {
  /// Forwards the request — including `body`, for POST/PUT/PATCH — to the resolved target.
  #[uniffi::method(default(headers = None, body = None))]
  pub async fn handle(
    &self,
    method: HttpMethod,
    uri: String,
    headers: Option<HashMap<String, String>>,
    body: Option<Vec<u8>>,
  ) -> Result<Arc<HttpResponse>, crate::Error> {
    let req = request(method, uri, headers, body)?;
    let resp = self.inner.handle(req).await?;
    HttpResponse::new(resp).await
  }
}
