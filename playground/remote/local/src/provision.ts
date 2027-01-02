import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { writeRemoteOutputs } from 'wvb-playground-tools';
import { cleanup } from './cleanup.ts';
import { CONTROL_PATH, DATA_DIR, HOSTNAME, PORT } from './shared.ts';

const STARTUP_TIMEOUT = 10_000;

await cleanup();
await fs.mkdir(DATA_DIR, { recursive: true });

const logFilePath = path.join(DATA_DIR, 'server.log');
const log = await fs.open(logFilePath, 'w');
const child = spawn(process.execPath, [path.join(import.meta.dirname, 'server.ts')], {
  detached: true,
  stdio: ['ignore', log.fd, log.fd],
});
child.unref();
await log.close();

const baseUrl = `http://${HOSTNAME}:${PORT}`;
const deadline = Date.now() + STARTUP_TIMEOUT;
while (!(await isReady())) {
  if (child.exitCode != null || Date.now() > deadline) {
    child.kill();
    throw new Error(`Server did not start:\n${await fs.readFile(logFilePath, 'utf8')}`);
  }
  await setTimeout(100);
}

await writeRemoteOutputs('local', { type: 'local', baseUrl, baseDir: DATA_DIR });
console.log(`Local remote: ${baseUrl} (pid: ${child.pid})`);

async function isReady(): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}${CONTROL_PATH}`);
    const { pid } = (await response.json()) as { pid: number };
    return pid === child.pid;
  } catch {
    return false;
  }
}
