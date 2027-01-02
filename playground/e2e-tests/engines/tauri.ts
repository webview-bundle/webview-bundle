import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import {
  defineEngine,
  EngineError,
  type EngineHandle,
  type NodeRef,
  resolveExpression,
  type SemanticNode,
} from '@e2e-dev/core/engine';
import WebDriver, { type Client } from 'webdriver';
import { findElement, type PageSnapshot, readPage } from './in-page.ts';

const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';
/** A script gets no answer if its page navigates away, so a short timeout lets it run again soon. */
const SCRIPT_TIMEOUT = 2_000;
const STOP_TIMEOUT = 5_000;

export interface TauriEngineOptions {
  /** Executable of an app that embeds `tauri-plugin-wdio-webdriver`. */
  executablePath: string;
}

interface RunningApp {
  process: ChildProcess;
  client: Client;
}

/**
 * Drives a Tauri app through the WebDriver server that `tauri-plugin-wdio-webdriver` embeds into
 * it. An attempt starts with an empty data directory, which `app.restart()` keeps.
 */
export function tauri({
  executablePath,
}: TauriEngineOptions): EngineHandle<object, 'tauri', 'attempt'> {
  let app: RunningApp | undefined;
  let dataDir: string | undefined;
  let artifactsDir = '';
  let screenshots = 0;

  async function launch(signal: AbortSignal): Promise<void> {
    await stop();
    dataDir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'wvb-playground-tauri-'));
    app = await startApp(executablePath, dataDir, signal);
  }

  async function stop(): Promise<void> {
    const running = app;
    app = undefined;
    if (running != null) {
      await stopProcess(running.process);
    }
  }

  async function removeData(): Promise<void> {
    if (dataDir != null) {
      await fs.rm(dataDir, { recursive: true, force: true });
      dataDir = undefined;
    }
  }

  function getClient(): Client {
    if (app == null) {
      throw new EngineError('INVALID_STATE', 'the app is not open', { retryable: false });
    }
    return app.client;
  }

  async function readSnapshot(): Promise<PageSnapshot> {
    const client = getClient();
    try {
      return JSON.parse((await client.executeScript(toScript(readPage), [])) as string);
    } catch (e) {
      if (isWebDriverError(e, 'javascript error') || isWebDriverError(e, 'script timeout')) {
        throw new EngineError('NODE_STALE', 'the page is navigating', {
          retryable: true,
          cause: e,
        });
      }
      throw e;
    }
  }

  async function tap(ref: NodeRef): Promise<void> {
    const client = getClient();
    const element = (await client.executeScript(toScript(findElement), [ref.id])) as {
      [ELEMENT_KEY]: string;
    } | null;
    if (element == null) {
      throw new EngineError('NODE_STALE', 'the element is gone', { retryable: true });
    }
    await client.elementClick(element[ELEMENT_KEY]);
  }

  return defineEngine<object, 'tauri', 'attempt'>({
    name: 'tauri',
    version: '0.0.0',
    spiVersion: 1,
    platform: 'tauri',
    isolation: 'attempt',
    async startAttempt(context) {
      artifactsDir = context.artifactsDir;
      screenshots = 0;
    },
    async endAttempt() {
      await stop();
      await removeData();
    },
    async observe() {
      const { url, viewport, root } = await readSnapshot();
      return { location: url, viewport, root: toSemanticNode(root) };
    },
    async locate(expression) {
      const { root } = await readSnapshot();
      return resolveExpression(expression, [toSemanticNode(root)]);
    },
    actions: ['tap'],
    perform: ref => tap(ref),
    // Without `open`, `app.open()` launches the app through `restart`.
    session: {
      restart: ({ signal }) => launch(signal),
      async reset({ signal }) {
        await stop();
        await removeData();
        await launch(signal);
      },
    },
    artifacts: {
      async screenshot() {
        const image = await getClient().takeScreenshot();
        screenshots += 1;
        const file = path.join('screenshots', `${screenshots}.png`);
        await fs.mkdir(path.join(artifactsDir, 'screenshots'), { recursive: true });
        await fs.writeFile(path.join(artifactsDir, file), image, 'base64');
        return file;
      },
    },
  });
}

async function startApp(
  executablePath: string,
  dataDir: string,
  signal: AbortSignal
): Promise<RunningApp> {
  const port = await findFreePort();
  const child = spawn(executablePath, [], {
    env: {
      ...process.env,
      TAURI_WEBDRIVER_PORT: String(port),
      WVB_PLAYGROUND_DATA_DIR: dataDir,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let spawnError: Error | undefined;
  child.once('error', e => {
    spawnError = e;
  });

  try {
    while (!(await isReady(port))) {
      signal.throwIfAborted();
      if (spawnError != null || child.exitCode != null) {
        throw new Error(`The app did not start: ${executablePath}`, { cause: spawnError });
      }
      await setTimeout(100);
    }
    const client = await WebDriver.newSession({
      hostname: '127.0.0.1',
      port,
      logLevel: 'error',
      capabilities: { browserName: 'tauri' },
    });
    await client.setTimeouts(undefined, undefined, SCRIPT_TIMEOUT);
    return { process: child, client };
  } catch (e) {
    await stopProcess(child);
    throw e;
  }
}

async function isReady(port: number): Promise<boolean> {
  try {
    return (await fetch(`http://127.0.0.1:${port}/status`)).ok;
  } catch {
    return false;
  }
}

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.pid == null || child.exitCode != null || child.signalCode != null) {
    return;
  }
  const exited = once(child, 'exit');
  child.kill();
  const killer = globalThis.setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT);
  await exited;
  clearTimeout(killer);
}

async function findFreePort(): Promise<number> {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

function toScript(fn: (...args: never[]) => unknown): string {
  return `return (${fn}).apply(null, arguments);`;
}

function toSemanticNode({ id, children, ...node }: PageSnapshot['root']): SemanticNode {
  return { ...node, ref: { id, revision: '' }, children: children.map(toSemanticNode) };
}

function isWebDriverError(e: unknown, name: string): boolean {
  return e instanceof Error && e.name === name;
}
