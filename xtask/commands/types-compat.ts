import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'clipanion';
import { execa } from 'execa';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { ROOT_DIR } from '../consts.ts';
import { loadAllWorkspaces, type Workspace } from '../workspaces.ts';

const NODE_TYPES = [
  'types-node-18',
  'types-node-20',
  'types-node-22',
  'types-node-24',
  '@types/node',
];
const ROOT_NODE_MODULES = path.join(ROOT_DIR, 'node_modules');

/** Checks the built declarations of the published packages against each supported `@types/node`. */
export class TypesCompatCommand extends Command {
  static paths = [['types-compat']];

  readonly colorMode = ColorModeOption;

  async execute(): Promise<number> {
    setColorMode(this.colorMode);
    const specifiers = (await loadAllWorkspaces()).flatMap(publicSpecifiers).sort();
    if (specifiers.length === 0) {
      throw new Error('no public entry points found');
    }
    const results = await Promise.all(NODE_TYPES.map(x => checkNodeTypes(x, specifiers)));
    for (const { version, errors } of results) {
      const status = errors.length === 0 ? c.success('ok') : c.error(`${errors.length} errors`);
      console.log(`${c.info(`[@types/node ${version}]`)} ${specifiers.length} entries: ${status}`);
      for (const error of errors) {
        console.error(`  ${error}`);
      }
    }
    return results.some(x => x.errors.length > 0) ? 1 : 0;
  }
}

function publicSpecifiers({ pkg, name }: Workspace): string[] {
  const { exports } = pkg;
  if (pkg.private === true || !name.startsWith('@wvb/')) {
    return [];
  }
  if (exports == null || typeof exports !== 'object' || Array.isArray(exports)) {
    return [];
  }
  return Object.keys(exports)
    .filter(x => x.startsWith('.') && !x.endsWith('.json') && !x.includes('*'))
    .map(x => `${name}${x.slice(1)}`);
}

async function checkNodeTypes(
  nodeTypes: string,
  specifiers: string[]
): Promise<{ version: string; errors: string[] }> {
  const nodeTypesDir = path.join(ROOT_NODE_MODULES, nodeTypes);
  const { version } = JSON.parse(
    await fs.readFile(path.join(nodeTypesDir, 'package.json'), 'utf8')
  );
  const tmpdir = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(tmpdir, 'wvb-types-compat-'));
  try {
    await linkNodeModules(path.join(dir, 'node_modules'), nodeTypesDir);
    const source = specifiers.map((x, i) => `export * as m${i} from '${x}';\n`).join('');
    await fs.writeFile(path.join(dir, 'esm.mts'), source);
    await fs.writeFile(path.join(dir, 'cjs.cts'), source);
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          noEmit: true,
          strict: true,
          skipLibCheck: false,
          target: 'ES2022',
          lib: ['ESNext', 'DOM', 'DOM.Iterable'],
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          // Resolving links to the repository would load its own `@types/node`.
          preserveSymlinks: true,
          types: ['node'],
          listFiles: true,
        },
        files: ['esm.mts', 'cjs.cts'],
      })
    );
    const { stdout, exitCode } = await execa(
      process.execPath,
      [path.join(ROOT_NODE_MODULES, 'typescript/bin/tsc'), '-p', dir, '--pretty', 'false'],
      { cwd: dir, reject: false, maxBuffer: 64 * 1024 * 1024 }
    );
    return { version, errors: collectErrors(stdout, exitCode) };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function linkNodeModules(target: string, nodeTypesDir: string): Promise<void> {
  await fs.mkdir(path.join(target, '@types'), { recursive: true });
  const link = (from: string, to: string) => fs.symlink(from, path.join(target, to), 'junction');
  for (const name of await fs.readdir(ROOT_NODE_MODULES)) {
    if (!name.startsWith('.') && name !== '@types') {
      await link(path.join(ROOT_NODE_MODULES, name), name);
    }
  }
  for (const name of await fs.readdir(path.join(ROOT_NODE_MODULES, '@types'))) {
    if (name !== 'node') {
      await link(path.join(ROOT_NODE_MODULES, '@types', name), `@types/${name}`);
    }
  }
  await link(nodeTypesDir, '@types/node');
}

function collectErrors(output: string, exitCode: number | undefined): string[] {
  const lines = output.split('\n');
  const errors = lines
    .filter(x => /\berror TS\d+:/.test(x))
    .filter(x => !x.startsWith('node_modules/') || x.startsWith('node_modules/@wvb/'));
  const loaded = lines.filter(x => /@types\/node\/index\.d\.ts$/.test(x));
  if (loaded.length !== 1) {
    errors.push(`expected one @types/node, loaded ${loaded.length}: ${loaded.join(', ')}`);
  }
  if (exitCode == null) {
    errors.push('tsc did not exit normally');
  }
  return errors;
}
