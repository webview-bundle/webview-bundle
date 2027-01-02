import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test as base } from 'e2e';
import { loadRemoteOutputs } from 'wvb-playground-tools';
import type config from './e2e.config.ts';

const execFileAsync = promisify(execFile);

export const test = base.extend<{ launched: void }, { installed: void }, typeof config>({
  installed: [
    async ({ platform, device }, use) => {
      if (platform === 'android' || platform === 'ios') {
        await device.installApp(undefined, { reinstall: true });
      }
      if (platform === 'android') {
        await forwardLocalRemote();
      }
      await use();
    },
    { scope: 'worker', auto: true },
  ],
  /** Launches the app with no downloaded bundles, so that it starts from the builtin ones. */
  launched: [
    async ({ app, platform }, use) => {
      if (platform === 'android' || platform === 'ios') {
        // Launches the app too.
        await app.clearState();
      } else {
        await app.open();
      }
      await use();
    },
    { auto: true },
  ],
});

/** `localhost` in an emulator is the emulator itself. */
async function forwardLocalRemote(): Promise<void> {
  const { baseUrl } = await loadRemoteOutputs();
  const { hostname, port } = new URL(baseUrl);
  if (hostname !== '127.0.0.1') {
    return;
  }

  const { stdout } = await execFileAsync('adb', ['devices']);
  const serials = [...stdout.matchAll(/^(\S+)\tdevice$/gm)].map(x => x[1]!);
  for (const serial of serials) {
    await execFileAsync('adb', ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]);
  }
}
