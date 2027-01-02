import path from 'node:path';

/** Holds the uploaded bundles and the server log. */
export const DATA_DIR = path.join(import.meta.dirname, '..', '.data');
export const HOSTNAME = '127.0.0.1';
export const PORT = Number(process.env.PLAYGROUND_LOCAL_PORT ?? 4313);
/** Identifies the playground server, and shuts it down with `DELETE`. */
export const CONTROL_PATH = '/__playground';
