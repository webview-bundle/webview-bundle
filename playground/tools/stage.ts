import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const STAGE_FILE_PATH = path.join(import.meta.dirname, '..', '.stage');

/**
 * Suffix of the cloud resource names, which have to be globally unique. It is generated once and
 * kept in `playground/.stage`, so that a later `cleanup` finds the same resources.
 */
export async function getStage(): Promise<string> {
  const { PLAYGROUND_STAGE } = process.env;
  if (PLAYGROUND_STAGE != null && PLAYGROUND_STAGE.length > 0) {
    return PLAYGROUND_STAGE;
  }
  try {
    return (await fs.readFile(STAGE_FILE_PATH, 'utf8')).trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw e;
    }
  }
  const stage = randomBytes(4).toString('hex');
  await fs.writeFile(STAGE_FILE_PATH, `${stage}\n`);
  return stage;
}

/** The tool keeps the names of the remotes on the same cloud apart. */
export async function getResourceName(tool: 'cdk' | 'pulumi' | 'wrangler'): Promise<string> {
  return `wvb-playground-${tool}-${await getStage()}`;
}
