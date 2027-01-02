import fs from 'node:fs/promises';
import path from 'node:path';
import { Command, Option } from 'clipanion';
import { runCommand } from '../child_process.ts';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { ROOT_DIR } from '../consts.ts';
import { copyPackage } from '../mirroring.ts';
import { findTerraformModule } from '../terraform.ts';

export class TerraformMirroringBuildCommand extends Command {
  static paths = [['terraform', 'mirroring', 'build']];

  readonly modulePath = Option.String({ name: 'MODULE_PATH' });
  readonly colorMode = ColorModeOption;

  async execute(): Promise<number> {
    setColorMode(this.colorMode);

    const module = await findTerraformModule(this.modulePath);
    await this.#buildPackage(module.packageDir);

    await fs.rm(module.treeDir, { recursive: true, force: true });
    await copyPackage(module.absolutePath, module.treeDir);

    // Copy dist if exists.
    const distDir = path.join(module.absolutePath, 'dist');
    const distDirExists = await fs
      .access(distDir)
      .then(() => true)
      .catch(() => false);
    if (distDirExists) {
      await fs.cp(distDir, path.join(module.treeDir, 'dist'), { recursive: true });
    }

    console.log(`${c.info('[terraform-mirroring-build]')} Copy package into: ${module.treeDir}`);
    return 0;
  }

  async #buildPackage(packageDir: string): Promise<void> {
    const { name } = JSON.parse(await fs.readFile(path.join(packageDir, 'package.json'), 'utf8'));
    await runCommand(
      'yarn',
      ['workspaces', 'foreach', '-Rp', '--topological-dev', '--from', name, 'run', 'build'],
      { cwd: ROOT_DIR, prefix: `${c.dim('[build]')} `, reject: true }
    );
  }
}
