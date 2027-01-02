import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const GITHUB_REPO = {
  owner: 'webview-bundle',
  name: 'webview-bundle',
};

export function getGitHubRepoUrl(host = 'https://github.com'): URL {
  const path = `${GITHUB_REPO.owner}/${GITHUB_REPO.name}`;

  if (!URL.canParse(path, host)) {
    throw new Error('Invalid github repo url');
  }

  return new URL(path, host);
}
