import { Cli } from 'clipanion';
import { IosMirroringBuildCommand } from './commands/ios-mirroring-build.ts';
import { IosMirroringPushCommand } from './commands/ios-mirroring-push.ts';
import { PlaygroundRunCommand, PlaygroundStepCommand } from './commands/playground.ts';
import { ResolveLockfileCommand } from './commands/resolve-lockfile.ts';
import { SizeCollectCommand, SizeCompareCommand } from './commands/size.ts';
import { TerraformMirroringBuildCommand } from './commands/terraform-mirroring-build.ts';
import { TerraformMirroringPushCommand } from './commands/terraform-mirroring-push.ts';
import { TerraformModulesCommand } from './commands/terraform-modules.ts';

const [, , ...args] = process.argv;

const cli = new Cli({
  binaryLabel: 'xtask',
  binaryName: 'xtask',
  binaryVersion: '0.0.0',
});

cli.register(IosMirroringBuildCommand);
cli.register(IosMirroringPushCommand);
cli.register(PlaygroundRunCommand);
cli.register(PlaygroundStepCommand);
cli.register(ResolveLockfileCommand);
cli.register(SizeCollectCommand);
cli.register(SizeCompareCommand);
cli.register(TerraformMirroringBuildCommand);
cli.register(TerraformMirroringPushCommand);
cli.register(TerraformModulesCommand);
cli.runExit(args);
