import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';
import { listVersions, pickVersion } from './versions.ts';

export interface BuildWebviewOptions {
  /** Build only this version. Every version under `versions/` is built by default. */
  version?: string;
}

/** Build `versions/<version>` of the webview package into `dist/<version>`. */
export async function buildWebview(
  cwd: string = process.cwd(),
  { version }: BuildWebviewOptions = {}
): Promise<void> {
  const versions = version != null ? [await pickVersion(version, cwd)] : await listVersions(cwd);
  if (versions.length === 0) {
    throw new Error(`No versions to build: ${path.join(cwd, 'versions')}`);
  }

  for (const version of versions) {
    const root = path.join(cwd, 'versions', version);
    await build({
      configFile: path.join(cwd, 'vite.config.ts'),
      root,
      build: {
        outDir: path.join(cwd, 'dist', version),
        // Vite does not empty an outDir outside of the root unless it is set explicitly.
        emptyOutDir: true,
        rolldownOptions: { input: await listPages(root) },
      },
    });
  }
}

async function listPages(root: string): Promise<string[]> {
  const pages = await Array.fromAsync(fs.glob('**/*.html', { cwd: root }));
  return pages.map(x => path.join(root, x));
}
