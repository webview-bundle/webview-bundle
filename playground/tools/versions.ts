import fs from 'node:fs/promises';
import path from 'node:path';

export async function listVersions(cwd: string): Promise<string[]> {
  const versionsDir = path.join(cwd, 'versions');
  const versionDirents = await fs.readdir(versionsDir, { withFileTypes: true });
  const versions = versionDirents.filter(x => x.isDirectory()).map(x => x.name);

  return versions;
}

export async function pickVersion(
  version: string | null | undefined,
  cwd: string
): Promise<string> {
  const versions = await listVersions(cwd);
  const targetVersion = versions.find(x => x === version);
  if (targetVersion == null) {
    throw new Error(`Unknown version: ${version} (candidates: ${versions.join(', ')})`);
  }

  return targetVersion;
}
