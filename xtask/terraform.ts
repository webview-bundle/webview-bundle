import path from 'node:path';
import { last } from 'es-toolkit';
import { glob } from 'tinyglobby';
import { ROOT_DIR } from './consts.ts';

export interface TerraformModule {
  /** Relative from root directory. */
  path: string;
  absolutePath: string;
  terraformRepositoryName: string;
  /** Package that contains the module. Its version is the version of the module. */
  packageDir: string;
  /** Generated content of the mirror repository. */
  treeDir: string;
  /** Clone of the mirror repository. */
  repoDir: string;
}

export async function findAllTerraformModules() {
  const packagesDir = path.join(ROOT_DIR, 'packages');
  const dirs = await glob('**/terraform', {
    ignore: ['**/dist/**', '**/node_modules/**', '**/target/**'],
    onlyDirectories: true,
    expandDirectories: false,
    followSymbolicLinks: false,
    dot: false,
    cwd: packagesDir,
    absolute: true,
  });

  const modules = dirs.map((dir): TerraformModule => {
    const relativePath = path.relative(ROOT_DIR, dir);
    const terraformRepositoryName = getTerraformRepositoryName(relativePath);
    const module: TerraformModule = {
      path: relativePath,
      absolutePath: dir,
      terraformRepositoryName,
      packageDir: path.dirname(dir),
      treeDir: path.join(ROOT_DIR, '.terraform-mirroring', terraformRepositoryName),
      repoDir: path.join(ROOT_DIR, '.terraform-mirroring', 'repo', terraformRepositoryName),
    };

    return module;
  });

  return modules;
}

export async function findTerraformModule(modulePath: string): Promise<TerraformModule> {
  const absolutePath = path.resolve(ROOT_DIR, modulePath);
  const modules = await findAllTerraformModules();
  const module = modules.find(x => path.relative(x.absolutePath, absolutePath) === '');

  if (module == null) {
    throw new Error(
      `No terraform module at "${modulePath}". Found: ${modules.map(x => x.path).join(', ')}`
    );
  }

  return module;
}

function getTerraformRepositoryName(relativePath: string): string {
  const splits = relativePath.split(path.sep);
  if (last(splits) !== 'terraform') {
    throw new Error(`Invalid package path for terraform: ${relativePath}`);
  }

  const provider = splits.at(-2);
  if (provider == null) {
    throw new Error(`Invalid package path for terraform: ${relativePath}`);
  }

  // The Terraform registry requires the name `terraform-<provider>-<name>`.
  return `terraform-${provider}-webview-bundle`;
}
