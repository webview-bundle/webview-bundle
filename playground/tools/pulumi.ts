import { capture, run } from './run.ts';
import { getStage } from './stage.ts';

/** Creates or updates the stack of the current package, and returns its outputs. */
export async function pulumiUp<T>(config: Record<string, string>): Promise<T> {
  const stage = await getStage();
  run('pulumi', ['stack', 'select', '--create', stage]);
  for (const [key, value] of Object.entries(config)) {
    run('pulumi', ['config', 'set', '--stack', stage, key, value]);
  }
  run('pulumi', ['up', '--yes', '--skip-preview', '--stack', stage]);
  return JSON.parse(capture('pulumi', ['stack', 'output', '--json', '--stack', stage]));
}

export async function pulumiDestroy(): Promise<void> {
  const stage = await getStage();
  run('pulumi', ['destroy', '--yes', '--skip-preview', '--stack', stage]);
  run('pulumi', ['stack', 'rm', '--yes', stage]);
}
