mod body;
mod bundle;
mod encoding;
#[cfg(feature = "tracing")]
mod http_ext;
#[cfg(feature = "protocol-proxy")]
mod proxy;
mod uri;

use async_trait::async_trait;

/// A protocol response, whose body may be streamed; see [`ResponseBody`].
pub type ProtocolResponse = http::Response<ResponseBody>;

#[async_trait]
pub trait Protocol: Send + Sync {
  async fn handle(&self, request: http::Request<Vec<u8>>) -> crate::Result<ProtocolResponse>;
}

pub use body::*;
pub use bundle::*;
pub use encoding::*;
pub use uri::*;

#[cfg(feature = "protocol-proxy")]
pub use proxy::*;
