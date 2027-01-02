import { webviewBundleServer } from '@wvb/remote-local/server';
import { CONTROL_PATH, DATA_DIR, HOSTNAME, PORT } from './shared.ts';

const server = webviewBundleServer({ baseDir: DATA_DIR });
server.get(CONTROL_PATH, c => c.json({ pid: process.pid }));
server.delete(CONTROL_PATH, c => {
  setImmediate(() => process.exit(0));
  return c.body(null, 204);
});
server.serve({ hostname: HOSTNAME, port: PORT });
