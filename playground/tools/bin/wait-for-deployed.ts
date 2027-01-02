#!/usr/bin/env node
import path from 'node:path';
import { waitForDeployed } from '../propagation.ts';
import { loadRemoteOutputs } from '../remote.ts';
import { pickVersion } from '../versions.ts';

const cwd = process.cwd();
const version = await pickVersion(process.env.VERSION, cwd);
await waitForDeployed(await loadRemoteOutputs(), path.basename(cwd), version);
