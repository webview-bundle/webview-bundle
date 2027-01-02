import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bundleProtocol, webviewBundle } from '@wvb/electron';
import { app, BrowserWindow } from 'electron';

const builtinDir = app.isPackaged
  ? process.resourcesPath
  : path.join(import.meta.dirname, '..', '.wvb', 'builtin');
const remote: { baseUrl: string } = JSON.parse(
  readFileSync(path.join(builtinDir, 'remote.json'), 'utf8')
);

const wvb = webviewBundle({
  source: { builtinDir: path.join(builtinDir, 'bundles') },
  updater: { remote },
  protocols: [bundleProtocol('app')],
});

async function bootstrap() {
  await wvb.ready();

  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      contextIsolation: true,
      preload: path.join(import.meta.dirname, 'preload.cjs'),
    },
  });
  await win.loadURL('app://basic.wvb');
}

app.on('window-all-closed', () => app.quit());

void bootstrap();
