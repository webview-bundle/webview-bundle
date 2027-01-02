import { spawnSync } from 'node:child_process';

/** Runs a command in the current package, and throws if it fails. */
export function run(command: string, args: string[], env: Record<string, string> = {}): void {
  const { status, error } = spawnSync(command, args, {
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  if (error != null) {
    throw error;
  }
  if (status !== 0) {
    throw new Error(`"${command} ${args[0]}" exited with ${status}`);
  }
}

/** Runs a command in the current package, and returns its stdout. */
export function capture(command: string, args: string[], env: Record<string, string> = {}): string {
  const { status, stdout, error } = spawnSync(command, args, {
    env: { ...process.env, ...env },
    stdio: ['inherit', 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  if (error != null) {
    throw error;
  }
  if (status !== 0) {
    throw new Error(`"${command} ${args[0]}" exited with ${status}`);
  }
  return stdout;
}
