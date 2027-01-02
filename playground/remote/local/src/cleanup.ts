import fs from 'node:fs/promises';
import { findRemoteOutputs, removeRemoteOutputs } from 'wvb-playground-tools';
import { CONTROL_PATH, DATA_DIR } from './shared.ts';

export async function cleanup(): Promise<void> {
  const outputs = await findRemoteOutputs('local');
  if (outputs != null) {
    await fetch(`${outputs.baseUrl}${CONTROL_PATH}`, { method: 'DELETE' }).catch(() => {});
  }
  await fs.rm(DATA_DIR, { recursive: true, force: true });
  await removeRemoteOutputs('local');
}

if (import.meta.main) {
  await cleanup();
}
