#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadRemoteOutputs } from '../remote.ts';

const [file] = process.argv.slice(2);
if (file == null) {
  throw new Error('Usage: wvb-playground-write-remote-json <file>');
}

const { baseUrl } = await loadRemoteOutputs();
await fs.mkdir(path.dirname(file), { recursive: true });
await fs.writeFile(file, `${JSON.stringify({ baseUrl }, null, 2)}\n`);
