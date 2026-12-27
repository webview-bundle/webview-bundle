import fs from 'node:fs/promises';
import path from 'node:path';

const frameworkName = 'WebviewBundleFFI.xcframework';

const targetPath = path.join(
  import.meta.dirname,
  '..',
  '..',
  'ffi',
  'dist',
  'apple',
  frameworkName
);
const destPath = path.join(import.meta.dirname, '..', frameworkName);

const targetStat = await fs.stat(targetPath).catch(() => null);
if (targetStat == null) {
  throw new Error(`${targetPath} does not exists.`);
}

await fs.rm(destPath, { force: true });
await fs.symlink(path.relative(path.dirname(destPath), targetPath), destPath);
