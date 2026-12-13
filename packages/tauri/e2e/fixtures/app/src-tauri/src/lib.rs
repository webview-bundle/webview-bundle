use std::path::{Path, PathBuf};
use tauri::Manager;
use wvb_tauri::{Config, ProtocolConfig, SourceConfig};

/// Resolves the builtin bundle directory for the e2e run.
///
/// The e2e harness points the app at the committed builtin bundles directory via the
/// `WVB_E2E_BUNDLES_DIR` environment variable. As a fallback (e.g. a bundled app) it looks for a
/// `bundles` directory next to the executable.
fn resolve_bundles_dir<R: tauri::Runtime>(
  _app: &tauri::AppHandle<R>,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
  if let Ok(dir) = std::env::var("WVB_E2E_BUNDLES_DIR") {
    return Ok(PathBuf::from(dir));
  }
  let exe = std::env::current_exe()?;
  let dir = exe.parent().unwrap_or_else(|| Path::new(".")).join("bundles");
  Ok(dir)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let mut builder = tauri::Builder::default().plugin(wvb_tauri::init(
    Config::new()
      .source(SourceConfig::new().builtin_dir_fn(resolve_bundles_dir))
      .protocol(ProtocolConfig::bundle("bundle")),
  ));

  // Opt-in hooks for e2e runs that have no WebDriver (e.g. on macOS): `WVB_E2E_START_URL` opens
  // another page, which reports its results by navigating to `e2e-report://` with them as the
  // query. The report is written to `WVB_E2E_REPORT_FILE` and the app quits.
  if let Ok(report_file) = std::env::var("WVB_E2E_REPORT_FILE") {
    builder = builder.register_uri_scheme_protocol("e2e-report", move |ctx, request| {
      let _ = std::fs::write(&report_file, request.uri().query().unwrap_or_default());
      ctx.app_handle().exit(0);
      tauri::http::Response::builder()
        .status(204)
        .body(Vec::new())
        .unwrap()
    });
  }
  if let Ok(url) = std::env::var("WVB_E2E_START_URL") {
    builder = builder.setup(move |app| {
      if let Some(window) = app.get_webview_window("main") {
        window.navigate(url.parse()?)?;
      }
      Ok(())
    });
  }

  builder
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
