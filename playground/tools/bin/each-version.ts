#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { listVersions, pickVersion } from '../versions.ts';

const [command, ...args] = process.argv.slice(2);
if (command == null) {
  throw new Error('Usage: wvb-playground-each-version <command> [...args]');
}

const cwd = process.cwd();
const { VERSION } = process.env;
const versions = VERSION != null ? [await pickVersion(VERSION, cwd)] : await listVersions(cwd);

for (const version of versions) {
  const { status, error } = spawnSync(command, args, {
    env: { ...process.env, VERSION: version },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (error != null) {
    throw error;
  }
  if (status !== 0) {
    process.exit(status ?? 1);
  }
}
