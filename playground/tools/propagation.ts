import http from 'node:http';
import https from 'node:https';
import { text } from 'node:stream/consumers';
import { setTimeout } from 'node:timers/promises';
import type { RemoteOutputs } from './remote.ts';

const PROPAGATION_TIMEOUT = 150_000;
/**
 * A cloud remote answers from several caches, so it can serve the previous version again after it
 * has served the new one. Only a version that every request gets for this long counts as deployed.
 */
const STABLE_DURATION = 10_000;
const REQUESTS_PER_CHECK = 5;

/** Waits until the remote serves the version that was just deployed. */
export async function waitForDeployed(
  remote: RemoteOutputs,
  webview: string,
  version: string
): Promise<void> {
  const stableDuration = remote.type === 'local' ? 0 : STABLE_DURATION;
  const deadline = Date.now() + PROPAGATION_TIMEOUT;
  let servedSince: number | undefined;
  while (true) {
    if (await isServed(remote, webview, version)) {
      servedSince ??= Date.now();
      if (Date.now() - servedSince >= stableDuration) {
        return;
      }
    } else {
      servedSince = undefined;
    }
    if (Date.now() > deadline) {
      throw new Error(`Remote does not serve ${webview}@${version}`);
    }
    await setTimeout(1000);
  }
}

async function isServed(
  { baseUrl }: RemoteOutputs,
  webview: string,
  version: string
): Promise<boolean> {
  const versions = await Promise.all(
    Array.from({ length: REQUESTS_PER_CHECK }, () => fetchDeployedVersion(baseUrl, webview))
  );
  return versions.every(x => x === version);
}

/** Uses a new connection, as the app does. The same one would keep reaching the same cache. */
async function fetchDeployedVersion(baseUrl: string, webview: string): Promise<string | undefined> {
  const { get } = baseUrl.startsWith('https:') ? https : http;
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const headers = { 'wvb-update-protocol-version': '1', 'wvb-runtime-version': '1' };
    get(`${baseUrl}/update`, { agent: false, headers }, resolve).on('error', reject);
  });
  const body = await text(response);
  if (response.statusCode !== 200) {
    return undefined;
  }
  const { bundles } = JSON.parse(body) as { bundles: { name: string; version: string }[] };
  return bundles.find(x => x.name === webview)?.version;
}
