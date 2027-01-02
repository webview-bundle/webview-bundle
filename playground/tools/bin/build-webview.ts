#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { buildWebview } from '../build.ts';

const { values } = parseArgs({
  options: {
    version: { type: 'string' },
  },
});

await buildWebview(process.cwd(), { version: values.version });
