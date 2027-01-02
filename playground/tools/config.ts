import path from 'node:path';
import { type CompressionConfig, defineConfig } from '@wvb/config';
import { loadRemoteOutputs, remoteConfig } from './remote.ts';
import { pickVersion } from './versions.ts';

export interface PlaygroundWvbConfigOptions {
  compression?: CompressionConfig;
}

/**
 * Config of a webview package. The bundle is named after the package directory, and its version is
 * picked with the `VERSION` environment variable. `REMOTE` is only needed to upload and deploy.
 */
export function playgroundWvbConfig({ compression }: PlaygroundWvbConfigOptions = {}) {
  const cwd = process.cwd();
  const { REMOTE, VERSION } = process.env;

  return defineConfig(async () => {
    const version = await pickVersion(VERSION, cwd);
    const bundleName = path.basename(cwd);

    return {
      pack: {
        srcDir: path.join('dist', version),
        outFile: path.join('.wvb', `${bundleName}_${version}.wvb`),
        compression,
      },
      remote: {
        ...(REMOTE != null ? await remoteConfig(await loadRemoteOutputs()) : {}),
        bundleName,
        version,
        packBeforeUpload: false,
      },
    };
  });
}

/** Config of a native package, which installs the bundles deployed to `REMOTE` as builtin. */
export function playgroundNativeWvbConfig() {
  return defineConfig(async () => {
    const { baseUrl } = await loadRemoteOutputs();
    return { remote: { baseUrl } };
  });
}
