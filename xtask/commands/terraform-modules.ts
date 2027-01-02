import path from 'node:path';
import { Command, Option } from 'clipanion';
import * as t from 'typanion';
import { ROOT_DIR } from '../consts.ts';
import { findAllTerraformModules } from '../terraform.ts';

/** Prints the modules as JSON, for the matrix of the release workflow. */
export class TerraformModulesCommand extends Command {
  static paths = [['terraform', 'modules']];

  readonly releasePackages = Option.String('--release-packages', {
    required: false,
    hidden: true,
    env: 'RELEASE_PACKAGES',
  });
  /** A snapshot publishes every package, so it includes every module. */
  readonly snapshotId = Option.String('--snapshot-id', {
    required: false,
    hidden: true,
    env: 'SNAPSHOT_ID',
  });

  async execute(): Promise<number> {
    const modules = await findAllTerraformModules();
    const releasePackages = this.#parseReleasePackages();

    const output = modules
      .filter(
        module =>
          releasePackages?.includes(
            path.relative(ROOT_DIR, module.packageDir).split(path.sep).join('/')
          ) ?? true
      )
      .map(module => ({ path: module.path, repository: module.terraformRepositoryName }));

    console.log(JSON.stringify(output));
    return 0;
  }

  #parseReleasePackages(): string[] | undefined {
    if (this.snapshotId || this.releasePackages == null) {
      return undefined;
    }
    const packages: unknown = JSON.parse(this.releasePackages);
    t.assert(packages, t.isArray(t.isString()));
    return packages;
  }
}
