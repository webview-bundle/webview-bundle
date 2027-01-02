import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Command, Option } from 'clipanion';
import { ColorModeOption, c, setColorMode } from '../console.ts';
import { getGitHubRepoUrl, ROOT_DIR } from '../consts.ts';
import { copyPackage } from '../mirroring.ts';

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

    const ffiChecksum = createHash('sha256')
      .update(await fs.readFile(this.xcframework))
      .digest('hex');
    const outDir = path.resolve(this.out);

    const files = await copyPackage(path.join(ROOT_DIR, 'packages', 'ios'), outDir, {
      excludes: [
        'e2e-tests/**',
        'e2e.config.ts',
        'package.json',
        'scripts/**',
        'TestApp/**',
        'tsconfig*.json',
        'WebviewBundle.xcframework',
      ],
    });
    await this.#rewritePackageSwift(path.join(outDir, 'Package.swift'), this.ffiTag, ffiChecksum);

    console.log(`${c.info('[ios-mirroring-build]')} ${files.length} files -> ${outDir}`);
    return 0;
  }

  async #rewritePackageSwift(file: string, ffiTag: string, ffiChecksum: string): Promise<void> {
    const source = await fs.readFile(file, 'utf8');
    const target =
      /(?:^[ \t]*\/\/.*\n)*^([ \t]*)\.binaryTarget\(name: "WebviewBundleFFI", path: "WebviewBundleFFI\.xcframework"\),$/gm;
    if (source.match(target)?.length !== 1) {
      throw new Error('Package.swift must have exactly one local WebviewBundleFFI binary target');
    }

    const rewritten = source.replace(target, (_, indent: string) => {
      return [
        '.binaryTarget(',
        '  name: "WebviewBundleFFI",',
        `  url: "${getGitHubRepoUrl()}/releases/download/${ffiTag}/WebviewBundleFFI.xcframework.zip",`,
        `  checksum: "${ffiChecksum}"`,
        '),',
      ]
        .map(line => `${indent}${line}`)
        .join('\n');
    });

    await fs.writeFile(file, rewritten, 'utf8');
  }
}
