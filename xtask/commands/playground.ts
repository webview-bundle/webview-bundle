import { Command, Option } from 'clipanion';
import { ColorModeOption, setColorMode } from '../console.ts';
import {
  PLAYGROUND_STEPS,
  type PlaygroundOptions,
  type PlaygroundStep,
  runPlayground,
  runPlaygroundStep,
} from '../playground.ts';

abstract class PlaygroundCommand extends Command {
  readonly remotes = Option.Array('--remote', {
    description: 'Remote to use, every one by default: a directory name in playground/remote',
  });
  readonly natives = Option.Array('--native', {
    description: 'Native app to use, every one by default: a directory name in playground/native',
  });
  readonly colorMode = ColorModeOption;

  protected get options(): PlaygroundOptions {
    return { remotes: this.remotes, natives: this.natives };
  }
}

/** Run every playground step, from building the webviews to cleaning up the remote. */
export class PlaygroundRunCommand extends PlaygroundCommand {
  static paths = [['playground', 'run']];

  readonly keep = Option.Boolean('--keep', false, {
    description: 'Keep the remote, to run single steps against it afterwards',
  });

  async execute() {
    setColorMode(this.colorMode);
    return (await runPlayground(this.options, { keep: this.keep })) ? 0 : 1;
  }
}

/** Run a single playground step. */
export class PlaygroundStepCommand extends PlaygroundCommand {
  static paths = PLAYGROUND_STEPS.map(step => ['playground', step]);

  async execute() {
    setColorMode(this.colorMode);
    const step = this.path[1] as PlaygroundStep;
    return (await runPlaygroundStep(step, this.options)) ? 0 : 1;
  }
}
