import { Cli } from 'clipanion';
import { AttwCommand } from './commands/attw.ts';
import { IosMirroringBuildCommand } from './commands/ios-mirroring-build.ts';
import { IosMirroringPushCommand } from './commands/ios-mirroring-push.ts';
import { ResolveLockfileCommand } from './commands/resolve-lockfile.ts';
import { SizeCollectCommand, SizeCompareCommand } from './commands/size.ts';
import { TypesCompatCommand } from './commands/types-compat.ts';

const [, , ...args] = process.argv;

const cli = new Cli({
  binaryLabel: 'xtask',
  binaryName: 'xtask',
  binaryVersion: '0.0.0',
});

cli.register(AttwCommand);
cli.register(IosMirroringBuildCommand);
cli.register(IosMirroringPushCommand);
cli.register(ResolveLockfileCommand);
cli.register(SizeCollectCommand);
cli.register(SizeCompareCommand);
cli.register(TypesCompatCommand);
cli.runExit(args);
