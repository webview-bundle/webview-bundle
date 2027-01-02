import { execFileSync } from 'node:child_process';
import path from 'node:path';

const cwd = path.join(import.meta.dirname, '..');
const run = (file: string, args: string[]) => execFileSync(file, args, { cwd, stdio: 'inherit' });

run('tuist', ['generate', '--no-open']);
run('xcodebuild', [
  '-quiet',
  '-workspace',
  'Webview Bundle Playground.xcworkspace',
  '-scheme',
  'WebviewBundlePlayground',
  '-destination',
  'generic/platform=iOS Simulator',
  '-derivedDataPath',
  '.build-xc',
  'ONLY_ACTIVE_ARCH=YES',
  `ARCHS=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`,
  'build',
]);
