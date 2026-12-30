import fs from 'node:fs/promises';
import path from 'node:path';
import { Command } from 'clipanion';
import { execa } from 'execa';
import { glob } from 'tinyglobby';
import { LIB_NAME, PKG_NAME } from '../cargo.ts';
import { DIST_DIR, PKG_DIR, ROOT_DIR } from '../consts.ts';
import { getProfileTargetDir, type Profile, ProfileOption } from '../profile.ts';
import { runCommand } from '../run.ts';
import { type AndroidTarget, AndroidTargetOption, AndroidTargetSchema } from '../target.ts';
import { generateUniffiBindings } from '../uniffi.ts';
import { zip } from '../zip.ts';

export class BuildAndroidCommand extends Command {
  static paths = [['build', 'android']];

  readonly profile = ProfileOption;
  readonly targets = AndroidTargetOption;

  async execute() {
    const targets = AndroidTargetSchema.array()
      .nonempty()
      .parse(this.targets ?? AndroidTargetSchema.options);

    const androidDir = path.join(DIST_DIR, 'android');

    const jniDir = path.join(androidDir, 'jniLibs');
    const zipPath = path.join(PKG_DIR, '.output', 'android.zip');
    const symbolsZipPath = path.join(PKG_DIR, '.output', 'android-symbols.zip');

    await fs.rm(androidDir, { force: true, recursive: true });

    let libPath: string;

    for (const target of targets) {
      libPath = await this.buildJniLibs(target, this.profile, jniDir);
    }

    const kotlinDir = path.join(androidDir, 'kotlin');
    await fs.mkdir(kotlinDir, { recursive: true });
    await generateUniffiBindings('kotlin', libPath!, kotlinDir);
    await fs.rename(
      path.join(kotlinDir, 'dev', 'wvb', 'wvb_ffi.kt'),
      path.join(kotlinDir, 'dev', 'wvb', 'WvbFFI.kt')
    );

    if (this.profile === 'release') {
      await this.zip(jniDir, symbolsZipPath, ['**/*.so']);
      await this.stripJniLibs(targets[0]!, jniDir);
    }
    await this.zip(androidDir, zipPath, ['jniLibs/**/*', 'kotlin/**/*']);
  }

  private async buildJniLibs(target: AndroidTarget, profile: Profile, jniDir: string) {
    const args = [
      'ndk',
      '--target',
      target,
      '-o',
      jniDir,
      'build',
      '--profile',
      profile,
      '--package',
      PKG_NAME,
    ];

    await runCommand('cargo', args, {
      cwd: ROOT_DIR,
      env: { CARGO_PROFILE_RELEASE_DEBUG: 'line-tables-only' },
      prefix: `[buildJniLibs:${target}]`,
      env: { AWS_LC_SYS_SMALL: '1' },
    });

    const libPath = path.join(getProfileTargetDir(profile, target), `lib${LIB_NAME}.so`);
    return libPath;
  }

  private async stripJniLibs(target: AndroidTarget, jniDir: string) {
    const { stdout } = await execa('cargo', ['ndk-env', '--target', target, '--json'], {
      cwd: ROOT_DIR,
    });
    const { CLANG_PATH: clangPath } = JSON.parse(stdout) as { CLANG_PATH: string };
    const llvmStripPath = path.join(path.dirname(clangPath), 'llvm-strip');
    const libPaths = await glob('**/*.so', { cwd: jniDir, absolute: true });

    await runCommand(llvmStripPath, ['--strip-unneeded', ...libPaths], {
      cwd: ROOT_DIR,
      prefix: '[stripJniLibs] ',
    });
  }

  private async zip(rootDir: string, zipPath: string, patterns: string[]) {
    await fs.rm(zipPath, { force: true });
    await fs.mkdir(path.dirname(zipPath), { recursive: true });

    await zip(zipPath, rootDir, patterns);
  }
}
