#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::error::Error;
use std::path::PathBuf;

use serde::Deserialize;
use tauri::{AppHandle, Manager, Wry};
use wvb_tauri::{Config, ProtocolConfig, RemoteConfig, SourceConfig, UpdaterConfig};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Remote {
  base_url: String,
}

/// Directory of the downloaded bundles. The e2e tests set the variable to start from an empty one.
fn data_dir(app: &AppHandle<Wry>) -> Result<PathBuf, Box<dyn Error>> {
  match std::env::var_os("WVB_PLAYGROUND_DATA_DIR") {
    Some(dir) => Ok(dir.into()),
    None => Ok(app.path().app_data_dir()?),
  }
}

fn main() {
  let remote: Remote = serde_json::from_str(include_str!("../../.wvb/builtin/remote.json"))
    .expect("invalid remote.json");

  tauri::Builder::default()
    .plugin(wvb_tauri::init(
      Config::new()
        .source(SourceConfig::new().remote_dir_fn(|app| Ok(data_dir(app)?.join("bundles"))))
        .remote(RemoteConfig::new(remote.base_url))
        .updater(
          UpdaterConfig::new().update_filepath_fn(|app| Ok(data_dir(app)?.join("update.json"))),
        )
        .protocol(ProtocolConfig::bundle("app")),
    ))
    .plugin(tauri_plugin_wdio_webdriver::init())
    .run(tauri::generate_context!())
    .expect("failed to run the application");
}
