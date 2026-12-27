import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execa } from 'execa';
import micromatch from 'micromatch';
import { ROOT_DIR } from './consts.ts';

const PACKAGE_DIR = path.join(ROOT_DIR, 'packages', 'ios');

/** Files that only work inside this repository. */
const EXCLUDES = [
  'e2e-tests/**',
  'e2e.config.ts',
  'package.json',
  'scripts/**',
  'TestApp/**',
  'tsconfig*.json',
  'WebviewBundleFFI.xcframework',
];

const REPO_URL = 'https://github.com/webview-bundle/webview-bundle';
const XCFRAMEWORK_ZIP = 'WebviewBundleFFI.xcframework.zip';

export interface FfiRelease {
  tag: string;
  checksum: string;
}

/** Points the binary target at a GitHub release instead of the local FFI build. */
export function toRemotePackageSwift(source: string, ffi: FfiRelease): string {
  if (!/^[0-9a-f]{64}$/.test(ffi.checksum)) {
    throw new Error(`Invalid xcframework checksum: "${ffi.checksum}"`);
  }
  const target =
    /(?:^[ \t]*\/\/.*\n)*^([ \t]*)\.binaryTarget\(name: "WebviewBundleFFI", path: "WebviewBundleFFI\.xcframework"\),$/gm;
  if (source.match(target)?.length !== 1) {
    throw new Error('Package.swift must have exactly one local WebviewBundleFFI binary target');
  }
  return source.replace(target, (_, indent: string) =>
    [
      '.binaryTarget(',
      '  name: "WebviewBundleFFI",',
      `  url: "${REPO_URL}/releases/download/${ffi.tag}/${XCFRAMEWORK_ZIP}",`,
      `  checksum: "${ffi.checksum}"`,
      '),',
    ]
      .map(line => `${indent}${line}`)
      .join('\n')
  );
}

export interface BuildMirrorOptions {
  outDir: string;
  ffi: FfiRelease;
}

export async function buildIosMirroringRepository({
  outDir,
  ffi,
}: BuildMirrorOptions): Promise<string[]> {
  const { stdout } = await execa(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: PACKAGE_DIR }
  );
  const files = [...new Set(stdout.split('\0').filter(Boolean))].filter(
    file => !micromatch.isMatch(file, EXCLUDES, { dot: true })
  );

  await fs.mkdir(outDir, { recursive: true });
  if ((await fs.readdir(outDir)).length > 0) {
    throw new Error(`Output directory is not empty: ${outDir}`);
  }
  for (const file of files) {
    const dest = path.join(outDir, file);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    // Follows symlinks, so generated bindings land as regular files.
    await fs.copyFile(path.join(PACKAGE_DIR, file), dest, constants.COPYFILE_EXCL);
  }
  await fs.copyFile(path.join(ROOT_DIR, 'LICENSE'), path.join(outDir, 'LICENSE'));
  await rewrite(path.join(outDir, 'Package.swift'), source => toRemotePackageSwift(source, ffi));
  return files;
}

async function rewrite(file: string, transform: (source: string) => string): Promise<void> {
  await fs.writeFile(file, transform(await fs.readFile(file, 'utf8')));
}

export interface PushMirrorOptions {
  /** A clone of the mirror repository with full history, on its default branch. */
  repoDir: string;
  treeDir: string;
  tag: string;
  sourceSha: string;
  /** Moves the default branch as well. Snapshots only push their tag. */
  updateBranch: boolean;
  dryRun?: boolean;
}

/**
 * Commits `treeDir` as the whole content of the mirror and pushes it with a tag.
 * A tag that already holds the same content is left alone, so a failed release can run again.
 */
export async function pushIosMirroringRepository(
  options: PushMirrorOptions
): Promise<'pushed' | 'unchanged'> {
  const { repoDir, treeDir, tag, sourceSha, updateBranch, dryRun = false } = options;
  const git = async (...args: string[]) => (await execa('git', args, { cwd: repoDir })).stdout;

  if ((await git('status', '--porcelain')) !== '') {
    throw new Error(`The mirror clone has uncommitted changes: ${repoDir}`);
  }
  const branch = await git('symbolic-ref', '--short', 'HEAD');

  for (const entry of await fs.readdir(repoDir)) {
    if (entry !== '.git') {
      await fs.rm(path.join(repoDir, entry), { recursive: true });
    }
  }
  await fs.cp(treeDir, repoDir, { recursive: true });
  await git('add', '--all', '--force');
  const tree = await git('write-tree');

  const existing = await execa('git', ['rev-parse', '--verify', '-q', `refs/tags/${tag}^{tree}`], {
    cwd: repoDir,
    reject: false,
  });
  if (existing.exitCode === 0) {
    if (existing.stdout === tree) {
      return 'unchanged';
    }
    throw new Error(
      `Tag ${tag} already exists with different content. Published versions must not change; release a new version instead.`
    );
  }

  const message = `${tag}\n\nSource: ${REPO_URL}/commit/${sourceSha}`;
  const commit = await git('commit-tree', tree, '-p', 'HEAD', '-m', message);
  await git('tag', tag, commit);

  const refs = [`refs/tags/${tag}`];
  if (updateBranch) {
    refs.unshift(`${commit}:refs/heads/${branch}`);
  }
  await git('push', '--atomic', ...(dryRun ? ['--dry-run'] : []), 'origin', ...refs);
  return 'pushed';
}
