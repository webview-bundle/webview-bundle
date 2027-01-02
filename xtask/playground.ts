import fs from 'node:fs/promises';
import path from 'node:path';
import CI from 'ci-info';
import { UsageError } from 'clipanion';
import { execa } from 'execa';
import { Listr, type ListrTask, PRESET_TIMER } from 'listr2';
import { c } from './console.ts';
import { ROOT_DIR } from './consts.ts';

const PLAYGROUND_DIR = path.join(ROOT_DIR, 'playground');

export const PLAYGROUND_STEPS = [
  'build',
  'provision',
  'pack',
  'upload',
  'deploy',
  'builtin',
  'build-native',
  'test',
  'cleanup',
] as const;
export type PlaygroundStep = (typeof PLAYGROUND_STEPS)[number];

const STEP_TITLES: Record<PlaygroundStep, string> = {
  build: 'Build remote and webviews',
  provision: 'Provision remote',
  pack: 'Pack webviews',
  upload: 'Upload every webview version',
  deploy: 'Deploy the first webview version',
  builtin: 'Install builtin bundles',
  'build-native': 'Build native app',
  test: 'Run e2e tests',
  cleanup: 'Clean up remote',
};

/** Steps that do not depend on a remote, so that they run once for every combination. */
const SHARED_STEPS: PlaygroundStep[] = ['build', 'pack'];
/** Steps whose output only works with the remote that they ran for. */
const NATIVE_STEPS: PlaygroundStep[] = ['builtin', 'build-native', 'test'];

/** Names of the remotes and native apps to use. Every one is used if it is not given. */
export interface PlaygroundOptions {
  remotes?: string[];
  natives?: string[];
}

interface Target {
  remote?: string;
  native?: string;
}

interface Workspace {
  name: string;
  dir: string;
  scripts: Record<string, string>;
}

interface Job {
  workspace: Workspace;
  script: string;
  args?: string[];
  env?: Record<string, string>;
}

class JobError extends Error {
  readonly output: string;

  constructor(job: Job, output: string) {
    super(`"${job.script}" failed in ${job.workspace.name}`);
    this.output = output;
  }
}

async function readWorkspace(dir: string): Promise<Workspace | null> {
  const workspaceDir = path.join(PLAYGROUND_DIR, dir);
  try {
    const raw = await fs.readFile(path.join(workspaceDir, 'package.json'), 'utf8');
    const { name, scripts = {} } = JSON.parse(raw);
    return { name, dir: workspaceDir, scripts };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw e;
  }
}

async function listWorkspaces(category: string): Promise<Workspace[]> {
  const dirs = await fs.readdir(path.join(PLAYGROUND_DIR, category));
  const workspaces = await Promise.all(dirs.sort().map(x => readWorkspace(path.join(category, x))));
  return workspaces.filter(x => x != null);
}

async function getWorkspace(category: string, name: string | undefined): Promise<Workspace> {
  const workspace = name != null ? await readWorkspace(path.join(category, name)) : null;
  if (workspace == null) {
    throw new Error(`Unknown ${category}: ${name}`);
  }
  return workspace;
}

/** Returns the picked names, or the defaults if nothing is picked. */
export function selectNames(
  category: string,
  candidates: string[],
  picked: string[] | undefined,
  defaults: string[]
): string[] {
  if (picked == null || picked.length === 0) {
    return defaults;
  }
  const unknown = picked.find(x => !candidates.includes(x));
  if (unknown != null) {
    throw new UsageError(`Unknown ${category}: ${unknown} (candidates: ${candidates.join(', ')})`);
  }
  return [...new Set(picked)];
}

/** Cloud remotes need credentials and cost money, so CI only uses the local one by default. */
export function defaultRemotes(candidates: string[], isCI: boolean): string[] {
  return isCI ? candidates.filter(x => x === 'local') : candidates;
}

/** iOS apps can only be built on macOS. */
export function defaultNatives(candidates: string[], platform: NodeJS.Platform): string[] {
  return platform === 'darwin' ? candidates : candidates.filter(x => x !== 'ios');
}

async function listNames(category: 'remote' | 'native'): Promise<string[]> {
  return (await listWorkspaces(category)).map(x => path.basename(x.dir));
}

async function selectRemotes({ remotes }: PlaygroundOptions): Promise<string[]> {
  const candidates = await listNames('remote');
  return selectNames('remote', candidates, remotes, defaultRemotes(candidates, CI.isCI));
}

async function selectProvisionedRemotes({ remotes }: PlaygroundOptions): Promise<string[]> {
  const candidates = await listNames('remote');
  const outputs = await Array.fromAsync(
    fs.glob('*/.outputs.json', { cwd: path.join(PLAYGROUND_DIR, 'remote') })
  );
  const provisioned = outputs.map(x => path.dirname(x)).sort();
  return selectNames('remote', candidates, remotes, provisioned);
}

async function selectNatives({ natives }: PlaygroundOptions): Promise<string[]> {
  const candidates = await listNames('native');
  return selectNames('native', candidates, natives, defaultNatives(candidates, process.platform));
}

async function firstVersion({ dir }: Workspace): Promise<string> {
  const versions = await fs.readdir(path.join(dir, 'versions'));
  const [version] = versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (version == null) {
    throw new Error(`No versions in ${dir}`);
  }
  return version;
}

async function planJobs(
  step: PlaygroundStep,
  options: PlaygroundOptions,
  target: Target
): Promise<Job[]> {
  const remote = () => getWorkspace('remote', target.remote);
  const native = () => getWorkspace('native', target.native);
  const webviews = () => listWorkspaces('webview');

  switch (step) {
    case 'build': {
      const remotes = await selectRemotes(options);
      const workspaces = [
        ...(await Promise.all(remotes.map(x => getWorkspace('remote', x)))),
        ...(await webviews()),
      ];
      return workspaces.filter(x => x.scripts.build != null).map(toJob('build'));
    }
    case 'provision':
      return [await remote()].map(toJob('provision'));
    case 'pack':
      return (await webviews()).map(toJob('wvb:pack'));
    case 'upload':
      return (await webviews()).map(toJob('wvb:upload'));
    case 'deploy':
      return Promise.all(
        (await webviews()).map(async workspace => ({
          ...toJob('wvb:deploy')(workspace),
          env: { VERSION: await firstVersion(workspace) },
        }))
      );
    case 'builtin':
      return [await native()].map(toJob('wvb:builtin'));
    case 'build-native':
      return [await native()].map(toJob('build'));
    case 'test': {
      const { native = '' } = target;
      const workspace = await getWorkspace('.', 'e2e-tests');
      return [
        {
          ...toJob('test')(workspace),
          args: ['--target', native],
          env: { NATIVE: native, WDIO_LOG_LEVEL: 'error' },
        },
      ];
    }
    case 'cleanup':
      return [await remote()].map(toJob('cleanup'));
  }
}

function toJob(script: string): (workspace: Workspace) => Job {
  return workspace => {
    // Yarn would look for a script with a colon in the other workspaces.
    if (workspace.scripts[script] == null) {
      throw new Error(`"${script}" script is not defined in ${workspace.name}`);
    }
    return { workspace, script };
  };
}

function createStepTask(
  step: PlaygroundStep,
  options: PlaygroundOptions,
  target: Target
): ListrTask {
  return {
    title: STEP_TITLES[step],
    task: async (_, task) => {
      const jobs = await planJobs(step, options, target);
      return task.newListr(
        jobs.map(job => ({
          title: `${job.workspace.name}: ${job.script}`,
          task: async (_, jobTask) => {
            const subprocess = execa(
              'yarn',
              ['workspace', job.workspace.name, 'run', job.script, ...(job.args ?? [])],
              {
                cwd: ROOT_DIR,
                env: { ...job.env, REMOTE: target.remote },
                stdin: 'ignore',
                all: true,
                reject: false,
              }
            );
            subprocess.all.pipe(jobTask.stdout(), { end: false });
            const { exitCode, all } = await subprocess;
            if (exitCode !== 0) {
              throw new JobError(job, all);
            }
          },
          rendererOptions: { outputBar: step === 'test' ? Infinity : 5 },
        }))
      );
    },
  };
}

function formatTarget({ remote, native }: Target): string {
  return [remote, native].filter(x => x != null).join(' / ');
}

/** Runs the steps in order, and stops at the first one that fails. */
async function runSteps(
  steps: PlaygroundStep[],
  options: PlaygroundOptions,
  target: Target = {}
): Promise<boolean> {
  const name = formatTarget(target);
  if (name.length > 0) {
    console.log(`\n${c.info(name)}`);
  }
  const tasks = new Listr(
    steps.map(step => createStepTask(step, options, target)),
    {
      concurrent: false,
      // Interrupting has to reach the cleanup step instead of exiting right away.
      registerSignalListeners: false,
      rendererOptions: { collapseErrors: false, collapseSubtasks: false, timer: PRESET_TIMER },
      fallbackRendererOptions: { timer: PRESET_TIMER },
    }
  );
  try {
    await tasks.run();
    return true;
  } catch (e) {
    if (e instanceof JobError) {
      console.error(`\n${e.message}\n\n${e.output}\n`);
    } else {
      console.error(e);
    }
    return false;
  }
}

async function planTargets(step: PlaygroundStep, options: PlaygroundOptions): Promise<Target[]> {
  if (SHARED_STEPS.includes(step)) {
    return [{}];
  }
  if (step === 'provision') {
    return (await selectRemotes(options)).map(remote => ({ remote }));
  }
  const remotes = await selectProvisionedRemotes(options);
  if (!NATIVE_STEPS.includes(step)) {
    return remotes.map(remote => ({ remote }));
  }
  if (remotes.length > 1) {
    throw new UsageError(
      `"${step}" needs a single remote. Pick one with --remote: ${remotes.join(', ')}`
    );
  }
  const natives = await selectNatives(options);
  return remotes.flatMap(remote => natives.map(native => ({ remote, native })));
}

/**
 * Runs a single step for every picked remote and native app. The steps after `provision` default
 * to the remotes that are provisioned.
 */
export async function runPlaygroundStep(
  step: PlaygroundStep,
  options: PlaygroundOptions
): Promise<boolean> {
  const targets = await planTargets(step, options);
  if (targets.length === 0) {
    console.log('No remote is provisioned.');
    return step === 'cleanup';
  }
  let passed = true;
  for (const target of targets) {
    passed = (await runSteps([step], options, target)) && passed;
  }
  return passed;
}

/**
 * Runs every step for every combination of the picked remotes and native apps. A failed
 * combination does not stop the others. Remotes are cleaned up even if a step fails or is
 * interrupted.
 */
export async function runPlayground(
  options: PlaygroundOptions,
  { keep }: { keep: boolean }
): Promise<boolean> {
  const remotes = await selectRemotes(options);
  const natives = await selectNatives(options);
  console.log(`Remotes: ${remotes.join(', ')}\nNative apps: ${natives.join(', ')}\n`);

  let interrupted = false;
  const onInterrupt = () => {
    interrupted = true;
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onInterrupt);

  const results: { name: string; passed: boolean }[] = [];
  const run = async (name: string, steps: PlaygroundStep[], target?: Target) => {
    const passed = await runSteps(steps, options, target);
    results.push({ name, passed });
    return passed;
  };
  try {
    if (await run('build webviews', ['build', 'pack'])) {
      for (const remote of remotes) {
        if (interrupted) {
          break;
        }
        if (await run(`${remote}: provision`, ['provision', 'upload'], { remote })) {
          for (const native of natives) {
            if (interrupted) {
              break;
            }
            // The tests of the previous native app have deployed other versions.
            const steps: PlaygroundStep[] = ['deploy', ...NATIVE_STEPS];
            await run(`${remote}: ${native}`, steps, { remote, native });
          }
        }
        if (!keep) {
          await run(`${remote}: cleanup`, ['cleanup'], { remote });
        }
      }
    }
  } finally {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onInterrupt);
  }

  console.log('\nResults');
  for (const { name, passed } of results) {
    console.log(passed ? c.success(`✔ ${name}`) : c.error(`✖ ${name}`));
  }
  return !interrupted && results.every(x => x.passed);
}
