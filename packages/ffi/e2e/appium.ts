import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { noop } from 'es-toolkit';
import { execa, type ResultPromise } from 'execa';
import { Agent, setGlobalDispatcher } from 'undici';

export const APPIUM_PORT = 4723;

// WebdriverIO sends its requests through an `Agent` of its own, timed out after
// `connectionRetryTimeout`, only while the global dispatcher is a plain `Agent`; any other one it
// uses as is. Node 26's `fetch` (as in `waitForAppiumServer`) installs one that isn't, whose
// headers timeout is undici's default 300s, so a session request outlasting that, as one building
// WebDriverAgent on CI can, fails with `UND_ERR_HEADERS_TIMEOUT`.
setGlobalDispatcher(new Agent());

if (!process.env.APPIUM_HOME) {
  process.env.APPIUM_HOME = path.join(os.homedir(), '.appium');
}

export const APPIUM_DRIVERS: Record<string, string> = JSON.parse(
  readFileSync(new URL('./appium-drivers.json', import.meta.url), 'utf8')
);

/**
 * Ensures the given Appium drivers are installed into `APPIUM_HOME` (default `~/.appium`).
 */
export async function ensureAppiumDrivers(drivers: string[]): Promise<void> {
  const installed = await listInstalledDrivers();
  for (const driver of drivers) {
    if (driver in installed) {
      continue;
    }
    const version = APPIUM_DRIVERS[driver];
    if (version == null) {
      throw new Error(`No version pinned for Appium driver "${driver}" in appium-drivers.json`);
    }
    console.log(`[appium] installing driver: ${driver}@${version}`);
    await execa('appium', ['driver', 'install', `${driver}@${version}`], {
      preferLocal: true,
      stdout: 'inherit',
      stderr: 'inherit',
      timeout: 5 * 60_000,
    });
  }
}

async function listInstalledDrivers(): Promise<Record<string, unknown>> {
  const { stdout } = await execa('appium', ['driver', 'list', '--installed', '--json'], {
    preferLocal: true,
    reject: false,
  });
  let installed: Record<string, unknown>;
  try {
    installed = JSON.parse(stdout || '{}');
  } catch {
    installed = {};
  }
  return installed;
}

export interface AppiumServer {
  port: number;
  stop: () => Promise<void>;
}

export async function startAppiumServer(port = APPIUM_PORT): Promise<AppiumServer> {
  console.log(`[appium] starting server on port ${port}`);
  const proc: ResultPromise = execa(
    'appium',
    ['--port', String(port), '--base-path', '/', '--log-level', 'error'],
    { preferLocal: true, stdout: 'inherit', stderr: 'inherit' }
  );
  proc.catch(noop);

  await waitForAppiumServer(port, 60_000);

  return {
    port,
    stop: async () => {
      proc.kill('SIGTERM');
      await proc.catch(noop);
    },
  };
}

async function waitForAppiumServer(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/status`);
      if (res.ok) {
        return;
      }
    } catch {}
    await delay(500);
  }
  throw new Error(`Appium server did not become ready on port ${port} within ${timeoutMs}ms`);
}
