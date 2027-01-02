import path from 'node:path';
import { Command, Option, UsageError } from 'clipanion';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { createMirroringRelease, pushMirroringRepository } from '../mirroring.ts';

/** Commits the generated mirror to a clone of its repository, tags it and pushes. */
export class IosMirroringPushCommand extends Command {
  static paths = [['ios', 'mirroring', 'push']];

  readonly tree = Option.String('--tree', {
    required: true,
    description: 'Output of "mirror build"',
  });
  readonly repo = Option.String('--repo', {
    required: true,
    description: 'Clone of the mirror repository, with its full history and tags',
  });
  readonly tag = Option.String('--tag', { required: true });
  readonly sourceSha = Option.String('--source-sha', { required: true });
  readonly tagOnly = Option.Boolean('--tag-only', false, {
    description: 'Leave the default branch as it is, for snapshots',
  });
  readonly githubToken = Option.String('--github-token', {
    required: false,
    env: 'GITHUB_TOKEN',
    description: 'Token to push and to create the release with',
  });
  readonly dryRun = Option.Boolean('--dry-run', false);
  readonly colorMode = ColorModeOption;

  async execute(): Promise<number> {
    setColorMode(this.colorMode);

    const createRelease = !this.tagOnly && !this.dryRun;
    if (createRelease && !this.githubToken) {
      throw new UsageError('GITHUB_TOKEN is required to create the release');
    }

    const result = await pushMirroringRepository({
      repoDir: path.resolve(this.repo),
      treeDir: path.resolve(this.tree),
      tag: this.tag,
      sourceSha: this.sourceSha,
      updateBranch: !this.tagOnly,
      githubToken: this.githubToken,
      dryRun: this.dryRun,
    });
    console.log(`${c.info('[ios-mirroring-push]')} ${this.tag}: ${result}`);

    if (createRelease && this.githubToken) {
      const release = await createMirroringRelease({
        repositoryName: 'webview-bundle-ios',
        tag: this.tag,
        sourceTag: `ios/${this.tag.replace(/^v/, '')}`,
        githubToken: this.githubToken,
      });
      console.log(`${c.info('[ios-mirroring-push]')} ${this.tag} release: ${release}`);
    }

    return 0;
  }
}
