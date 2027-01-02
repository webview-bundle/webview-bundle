import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Deploys an uploaded version, and waits until the remote serves it. */
export async function deploy(webview: string, version: string): Promise<void> {
  await execFileAsync(
    'yarn',
    ['workspace', `wvb-playground-webview-${webview}`, 'run', 'wvb:deploy'],
    { env: { ...process.env, VERSION: version }, shell: process.platform === 'win32' }
  );
}
