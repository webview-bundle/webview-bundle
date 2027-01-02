import fs from 'node:fs/promises';
import path from 'node:path';
import { Command, Option, UsageError } from 'clipanion';
import { cloneRepository, openRepository } from 'es-git';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { GITHUB_REPO, ROOT_DIR } from '../consts.ts';
import { createMirroringRelease, pushMirroringRepository } from '../mirroring.ts';
import { findTerraformModule, type TerraformModule } from '../terraform.ts';

export class TerraformMirroringPushCommand extends Command {
  static paths = [['terraform', 'mirroring', 'push']];

  readonly modulePath = Option.String({ name: 'MODULE_PATH' });
  readonly githubToken = Option.String('--github-token', {
    required: false,
    env: 'GITHUB_TOKEN',
    description: 'Token to push and to create the release with',
  });
  /** Pushes only a snapshot tag, without the default branch and a release. */
  readonly snapshotId = Option.String('--snapshot-id', {
    required: false,
    hidden: true,
    env: 'SNAPSHOT_ID',
  });
  readonly dryRun = Option.Boolean('--dry-run', false);
  readonly colorMode = ColorModeOption;

  async execute(): Promise<number> {
    setColorMode(this.colorMode);

    if (!this.dryRun && !this.githubToken) {
      throw new UsageError('GITHUB_TOKEN is required without --dry-run');
    }

    const module = await findTerraformModule(this.modulePath);
    const { version } = JSON.parse(
      await fs.readFile(path.join(module.packageDir, 'package.json'), 'utf8')
    );
    const tag = this.snapshotId ? `v${version}-${this.snapshotId}` : `v${version}`;

    await this.#clone(module);
    const result = await pushMirroringRepository({
      repoDir: module.repoDir,
      treeDir: module.treeDir,
      tag,
      sourceSha: (await openRepository(ROOT_DIR)).revparseSingle('HEAD'),
      updateBranch: !this.snapshotId,
      githubToken: this.githubToken,
      dryRun: this.dryRun,
    });
    this.#log(module, `${tag}: ${result}${this.dryRun ? ' (dry run)' : ''}`);

    if (!this.snapshotId && !this.dryRun && this.githubToken) {
      const release = await createMirroringRelease({
        repositoryName: module.terraformRepositoryName,
        tag,
        sourceTag: `${path.basename(module.packageDir)}/${version}`,
        githubToken: this.githubToken,
      });
      this.#log(module, `${tag} release: ${release}`);
    }

    return 0;
  }

  async #clone({ repoDir, terraformRepositoryName }: TerraformModule): Promise<void> {
    await fs.rm(repoDir, { recursive: true, force: true });

    const repo = await cloneRepository(
      `https://github.com/${GITHUB_REPO.owner}/${terraformRepositoryName}`,
      repoDir,
      {
        fetch: {
          credential: this.githubToken
            ? { type: 'Plain', username: 'x-access-token', password: this.githubToken }
            : undefined,
          downloadTags: 'All',
        },
      }
    );
    // The mirror has no branch until its first release.
    const head = repo.getReference('HEAD').symbolicTarget();
    if (head == null || repo.findReference(head) == null) {
      repo.setHead('refs/heads/main');
    }
  }

  #log(module: TerraformModule, message: string): void {
    console.log(
      `${c.info('[terraform-mirroring-push]')} ${module.terraformRepositoryName} ${message}`
    );
  }
}
