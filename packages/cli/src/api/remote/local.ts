import type { WebviewBundleServerInstance } from '@wvb/remote-local/server';
import { c } from '../../console.js';
import type { Logger } from '../../log.js';

export interface LocalRemoteParams {
  baseDir?: string;
  hostname?: string;
  port?: number;
  logger?: Logger;
  colorEnabled?: boolean;
}

export type LocalRemoteInstance = WebviewBundleServerInstance;

export async function localRemote(params: LocalRemoteParams): Promise<LocalRemoteInstance> {
  const { baseDir, hostname, port = 4313, logger } = params;

  const { webviewBundleServer } = await import('@wvb/remote-local/server');

  const server = webviewBundleServer({
    baseDir,
    onError: ({ error }) => {
      logger?.error('Failed to handle a request: {error}', { error });
    },
    access: {
      log: ({ context, status, duration }) => {
        const { pathname } = new URL(context.req.url);
        logger?.info(`${context.req.method} ${pathname} ${status} ${Math.round(duration)}ms`);
      },
    },
  });
  const instance = server.serve({
    hostname,
    port,
    onListen: info => {
      logger?.info(`Remote started: ${c.success(`http://${info.address}:${info.port}`)}`);
    },
  });

  return instance;
}
