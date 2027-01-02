import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { packager } from '@electron/packager';

const root = path.join(import.meta.dirname, '..');
const stageDir = path.join(root, '.package');
const builtinDir = path.join(root, '.wvb', 'builtin');

const require = createRequire(import.meta.url);
const packageJson = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));

await fs.rm(stageDir, { recursive: true, force: true });
await fs.mkdir(stageDir, { recursive: true });
await fs.cp(path.join(root, 'dist'), path.join(stageDir, 'dist'), { recursive: true });
await fs.writeFile(
  path.join(stageDir, 'package.json'),
  JSON.stringify({
    name: packageJson.name,
    version: '0.0.0',
    type: packageJson.type,
    main: packageJson.main,
  })
);

// Preserve package-relative native binding paths instead of bundling the loader into main.mjs.
const sdkDir = path.dirname(require.resolve('@wvb/electron/package.json'));
for (const entry of ['package.json', 'dist', 'node-bindings']) {
  await fs.cp(
    path.join(sdkDir, entry),
    path.join(stageDir, 'node_modules', '@wvb', 'electron', entry),
    { recursive: true }
  );
}

const [appPath] = await packager({
  dir: stageDir,
  name: 'WebviewBundlePlayground',
  out: path.join(root, 'out'),
  overwrite: true,
  electronVersion: require('electron/package.json').version,
  asar: { unpack: '**/*.node' },
  extraResource: [path.join(builtinDir, 'bundles'), path.join(builtinDir, 'remote.json')],
  prune: false,
});
console.log(`Packaged: ${appPath}`);
