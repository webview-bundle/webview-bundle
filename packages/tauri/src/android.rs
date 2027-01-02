use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::Runtime;
use tauri::async_runtime::Mutex;
use tauri::plugin::{PluginApi, PluginHandle};

const PLUGIN_IDENTIFIER: &str = "dev.wvb.tauri";
const PLUGIN_CLASS: &str = "WebviewBundlePlugin";
const DEFAULT_ASSET_DIR: &str = "bundles";

#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct AndroidOptions {
  pub builtin_extract: Option<AndroidBuiltinExtractOptions>,
}

impl AndroidOptions {
  pub fn new() -> Self {
    Self::default()
  }

  pub fn builtin_extract(mut self, builtin_extract: AndroidBuiltinExtractOptions) -> Self {
    self.builtin_extract = Some(builtin_extract);
    self
  }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AndroidBuiltinExtractOptions {
  Enabled {
    /// e.g. bundles/
    asset_dir: Option<String>,
    asset_manifest_filepath: Option<String>,
  },
  Disabled,
}

impl Default for AndroidBuiltinExtractOptions {
  fn default() -> Self {
    Self::Enabled {
      asset_dir: None,
      asset_manifest_filepath: None,
    }
  }
}

impl AndroidBuiltinExtractOptions {
  fn asset_paths(&self) -> Option<(PathBuf, String)> {
    let Self::Enabled {
      asset_dir,
      asset_manifest_filepath,
    } = self
    else {
      return None;
    };
    let dir = asset_dir
      .as_deref()
      .map(trim_asset_path)
      .unwrap_or(DEFAULT_ASSET_DIR);
    let manifest_filepath = asset_manifest_filepath
      .as_deref()
      .map(|x| trim_asset_path(x).to_string())
      .unwrap_or_else(|| format!("{dir}/{}", wvb::MANIFEST_FILENAME));
    Some((PathBuf::from(dir), manifest_filepath))
  }
}

fn trim_asset_path(path: &str) -> &str {
  path.trim_matches('/')
}

#[derive(Serialize)]
struct ReadAssetArgs<'a> {
  path: &'a str,
}

#[derive(Deserialize)]
struct ReadAssetResponse {
  content: Option<String>,
}

#[derive(Serialize)]
struct CopyAssetArgs<'a> {
  path: &'a Path,
  dest: &'a Path,
}

pub(crate) struct AndroidBuiltinExtractor<R: Runtime> {
  plugin: PluginHandle<R>,
  source: Arc<wvb::source::Source>,
  asset_dir: PathBuf,
  extracted: Mutex<HashSet<String>>,
}

impl<R: Runtime> AndroidBuiltinExtractor<R> {
  pub(crate) fn new<C: DeserializeOwned>(
    api: &PluginApi<R, C>,
    source: impl Into<Arc<wvb::source::Source>>,
    options: AndroidBuiltinExtractOptions,
  ) -> crate::Result<Option<Self>> {
    let Some((asset_dir, asset_manifest_filepath)) = options.asset_paths() else {
      return Ok(None);
    };
    let source = source.into();
    let plugin = api
      .register_android_plugin(PLUGIN_IDENTIFIER, PLUGIN_CLASS)
      .map_err(tauri::Error::from)?;
    let Some(manifest) = plugin
      .run_mobile_plugin::<ReadAssetResponse>(
        "readAsset",
        ReadAssetArgs {
          path: &asset_manifest_filepath,
        },
      )
      .map_err(tauri::Error::from)?
      .content
    else {
      return Ok(None);
    };

    let manifest_filepath = source.builtin_manifest().filepath();
    if !std::fs::read(manifest_filepath).is_ok_and(|extracted| extracted == manifest.as_bytes()) {
      let _ = std::fs::remove_dir_all(source.builtin_dir());
      std::fs::create_dir_all(source.builtin_dir())?;
      if let Some(parent) = manifest_filepath.parent() {
        std::fs::create_dir_all(parent)?;
      }
      std::fs::write(manifest_filepath, manifest)?;
    }

    Ok(Some(Self {
      plugin,
      source,
      asset_dir,
      extracted: Mutex::new(HashSet::new()),
    }))
  }

  pub(crate) async fn ensure(&self, bundle_name: impl Into<String>) -> crate::Result<()> {
    let bundle_name = bundle_name.into();

    let mut extracted = self.extracted.lock().await;
    if extracted.contains(&bundle_name) {
      return Ok(());
    }

    let versions = self
      .source
      .list_builtin_bundles()
      .await?
      .into_iter()
      .filter(|x| x.item.name == bundle_name)
      .map(|x| x.item.version)
      .collect::<Vec<_>>();

    for version in versions {
      let dest = self
        .source
        .get_builtin_bundle_filepath(&bundle_name, &version)?;
      if dest.exists() {
        continue;
      }
      self.copy_bundle(&dest).await?;
    }
    extracted.insert(bundle_name);
    Ok(())
  }

  async fn copy_bundle(&self, dest: &Path) -> crate::Result<()> {
    if let Some(parent) = dest.parent() {
      std::fs::create_dir_all(parent)?;
    }
    let temp = dest.with_extension("tmp");
    self
      .plugin
      .run_mobile_plugin_async::<IgnoredAny>(
        "copyAsset",
        CopyAssetArgs {
          path: &self.asset_filepath(dest)?,
          dest: &temp,
        },
      )
      .await
      .map_err(tauri::Error::from)?;
    std::fs::rename(&temp, dest)?;
    Ok(())
  }

  fn asset_filepath(&self, dest: &Path) -> crate::Result<PathBuf> {
    let relative = dest
      .strip_prefix(self.source.builtin_dir())
      .map_err(|_| crate::Error::FailToResolvePath(dest.to_string_lossy().to_string()))?;
    Ok(self.asset_dir.join(relative))
  }
}
