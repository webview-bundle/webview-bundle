import path from 'node:path';
import { electron } from '@e2e-dev/electron';
import { mobile } from '@e2e-dev/mobile';
import { defineConfig } from 'e2e';
import { tauri } from './engines/tauri.ts';

const NATIVE_DIR = path.join(import.meta.dirname, '..', 'native');
const isCI = process.env.CI != null;
const { REMOTE = 'local', NATIVE = 'all' } = process.env;

export default defineConfig({
  tests: 'tests/**/*.e2e.ts',
  output: path.join('.e2e', `${REMOTE}-${NATIVE}`),
  targets: [
    {
      name: 'electron',
      engine: electron({ executablePath: electronExecutablePath() }),
    },
    {
      name: 'tauri',
      engine: tauri({ executablePath: tauriExecutablePath() }),
    },
    {
      name: 'android',
      engine: mobile({ platform: 'android' }),
      app: {
        bundleId: 'dev.wvb.playground.android',
        appPath: path.join(NATIVE_DIR, 'android/app/build/outputs/apk/debug/app-debug.apk'),
      },
    },
    {
      name: 'ios',
      engine: mobile({ platform: 'ios' }),
      app: {
        bundleId: 'dev.wvb.playground.ios',
        appPath: path.join(
          NATIVE_DIR,
          'ios/.build-xc/Build/Products/Debug-iphonesimulator/WebviewBundlePlayground.app'
        ),
      },
    },
  ],
  // The tests deploy to one shared remote.
  workers: 1,
  assertionTimeout: isCI ? 30_000 : 10_000,
  reporters: isCI ? ['list', 'junit'] : ['list'],
});

function electronExecutablePath(): string {
  const name = 'WebviewBundlePlayground';
  const appDir = path.join(
    NATIVE_DIR,
    'electron/out',
    `${name}-${process.platform}-${process.arch}`
  );
  switch (process.platform) {
    case 'darwin':
      return path.join(appDir, `${name}.app`, 'Contents', 'MacOS', name);
    case 'win32':
      return path.join(appDir, `${name}.exe`);
    default:
      return path.join(appDir, name);
  }
}

function tauriExecutablePath(): string {
  const name = process.platform === 'win32' ? 'wvb-playground-tauri.exe' : 'wvb-playground-tauri';
  return path.join(NATIVE_DIR, 'tauri/src-tauri/target/debug', name);
}
