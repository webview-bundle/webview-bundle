import path from 'node:path';
import { Command, Option } from 'clipanion';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { pushIosMirroringRepository } from '../ios-mirroring.ts';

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
  readonly dryRun = Option.Boolean('--dry-run', false);
  readonly colorMode = ColorModeOption;

  async execute(): Promise<number> {
    setColorMode(this.colorMode);
    const result = await pushIosMirroringRepository({
      treeDir: path.resolve(this.tree),
      repoDir: path.resolve(this.repo),
      tag: this.tag,
      sourceSha: this.sourceSha,
      updateBranch: !this.tagOnly,
      dryRun: this.dryRun,
    });
    console.log(`${c.info('[ios-mirroring-push]')} ${this.tag}: ${result}`);
    return 0;
  }
}
