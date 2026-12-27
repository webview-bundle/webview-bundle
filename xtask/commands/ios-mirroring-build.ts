import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Command, Option } from 'clipanion';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { buildIosMirroringRepository } from '../ios-mirroring.ts';

/** Generates the content of the webview-bundle-ios repository from `packages/ios`. */
export class IosMirroringBuildCommand extends Command {
  static paths = [['ios', 'mirroring', 'build']];

  readonly out = Option.String('--out', {
    required: true,
    description: 'Empty directory to write to',
  });
  readonly ffiTag = Option.String('--ffi-tag', {
    required: true,
    description: 'Release holding the xcframework, such as "ffi/0.3.0"',
  });
  readonly xcframework = Option.String('--xcframework', {
    required: true,
    description: 'The xcframework zip of that release, to compute its checksum',
  });
  readonly colorMode = ColorModeOption;

  async execute(): Promise<number> {
    setColorMode(this.colorMode);
    const checksum = createHash('sha256')
      .update(await fs.readFile(this.xcframework))
      .digest('hex');
    const outDir = path.resolve(this.out);
    const files = await buildIosMirroringRepository({
      outDir,
      ffi: {
        tag: this.ffiTag,
        checksum,
      },
    });
    console.log(`${c.info('[ios-mirroring-build]')} ${files.length} files -> ${outDir}`);
    return 0;
  }
}
