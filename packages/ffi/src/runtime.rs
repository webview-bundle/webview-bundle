use std::future::Future;
use std::sync::LazyLock;

/// The runtime blocking calls drive their future on, so the tokio I/O (such as reading the bundle
/// file) the future does has a runtime to run on.
static RUNTIME: LazyLock<tokio::runtime::Runtime> = LazyLock::new(|| {
  tokio::runtime::Builder::new_multi_thread()
    .worker_threads(1)
    .thread_name("wvb-ffi-blocking")
    .enable_all()
    .build()
    .expect("failed to build the tokio runtime")
});

/// Runs `future` to completion on the calling thread.
pub(crate) fn block_on<F: Future>(future: F) -> F::Output {
  RUNTIME.block_on(future)
}
