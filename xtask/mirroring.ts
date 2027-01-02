import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openRepository, type PushOptions, type Remote } from 'es-git';
import { uniq } from 'es-toolkit';
import micromatch from 'micromatch';
import { GITHUB_REPO, getGitHubRepoUrl, ROOT_DIR } from './consts.ts';
import { createGitHubClient } from './github.ts';

const COMMITTER = {
  name: 'github-actions[bot]',
  email: '41898282+github-actions[bot]@users.noreply.github.com',
};

interface CopyPackageOptions {
  excludes?: string[];
}

export async function copyPackage(
  packageDir: string,
  outDir: string,
  options?: CopyPackageOptions
) {
  const { excludes = [] } = options ?? {};

  await fs.mkdir(outDir, { recursive: true });

  if ((await fs.readdir(outDir)).length > 0) {
    throw new Error(`Output directory is not empty: ${outDir}`);
  }

  const repo = await openRepository(ROOT_DIR);
  const prefix = path.relative(ROOT_DIR, packageDir).split(path.sep).join('/');
  const statuses = repo.statuses({
    show: 'Workdir',
    pathspecs: [prefix],
    disablePathspecMatch: true,
    includeUnmodified: true,
    includeIgnored: false,
  });

  const files = uniq(
    [...statuses.iter()]
      .map(entry => entry.path().slice(prefix.length + 1))
      .filter(file => !micromatch.isMatch(file, excludes, { dot: true }))
  );

  for (const file of files) {
    const dest = path.join(outDir, file);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(packageDir, file), dest, constants.COPYFILE_EXCL);
  }

  await fs.copyFile(path.join(ROOT_DIR, 'LICENSE'), path.join(outDir, 'LICENSE'));

  return files;
}

interface PushMirroringRepositoryParams {
  repoDir: string;
  treeDir: string;
  tag: string;
  sourceSha: string;
  updateBranch: boolean;
  githubToken?: string;
  dryRun?: boolean;
}

export async function pushMirroringRepository(
  params: PushMirroringRepositoryParams
): Promise<'pushed' | 'unchanged'> {
  const { repoDir, treeDir, tag, sourceSha, updateBranch, githubToken, dryRun = false } = params;

  const repo = await openRepository(repoDir);

  if (!repo.statuses({ includeIgnored: false }).isEmpty()) {
    throw new Error(`The mirror clone has uncommitted changes: ${repoDir}`);
  }

  const branch = repo.getReference('HEAD').symbolicTarget();
  if (branch == null) {
    throw new Error(`The mirror clone is not on a branch: ${repoDir}`);
  }

  for (const entry of await fs.readdir(repoDir)) {
    if (entry !== '.git') {
      await fs.rm(path.join(repoDir, entry), { recursive: true });
    }
  }

  await fs.cp(treeDir, repoDir, { recursive: true });
  const index = repo.index();
  index.addAll(['*'], { force: true });

  const tree = repo.getTree(index.writeTree());
  const tagRef = `refs/tags/${tag}`;
  const existing = repo.findReference(tagRef);

  if (existing != null) {
    if (existing.peelToTree().id() === tree.id()) {
      return 'unchanged';
    }
    throw new Error(
      `Tag ${tag} already exists with different content. Published versions must not change; release a new version instead.`
    );
  }

  const message = `${tag}\n\nSource: ${getGitHubRepoUrl()}/commit/${sourceSha}\n`;
  const head = repo.findReference(branch)?.target();
  const commit = repo.commit(tree, message, {
    author: COMMITTER,
    committer: COMMITTER,
    parents: head != null ? [head] : [],
  });
  repo.createLightweightTag(tag, repo.getCommit(commit).asObject());

  // libgit2 has no atomic push. The tag goes last, as a run that finds it does not push the branch.
  const refspecs = [...(updateBranch ? [`${commit}:${branch}`] : []), `${tagRef}:${tagRef}`];
  const remote = repo.getRemote('origin');
  for (const refspec of refspecs) {
    await gitPush(remote, refspec, githubToken, dryRun);
  }

  return 'pushed';
}

interface CreateMirroringReleaseParams {
  repositoryName: string;
  /** A tag that is already pushed to the mirror. */
  tag: string;
  /** Tag of the release in this repository, such as "ios/0.4.0". */
  sourceTag: string;
  githubToken: string;
}

export async function createMirroringRelease(
  params: CreateMirroringReleaseParams
): Promise<'created' | 'unchanged'> {
  const { repositoryName, tag, sourceTag, githubToken } = params;

  const { repos } = createGitHubClient(githubToken).rest;
  const repository = { owner: GITHUB_REPO.owner, repo: repositoryName };

  try {
    await repos.getReleaseByTag({ ...repository, tag });
    return 'unchanged';
  } catch (e) {
    if ((e as { status?: number }).status !== 404) {
      throw e;
    }
  }

  await repos.createRelease({
    ...repository,
    tag_name: tag,
    name: `${repositoryName} ${tag}`,
    body: `See the [release notes](${getGitHubRepoUrl()}/releases/tag/${sourceTag}).`,
  });

  return 'created';
}

async function gitPush(
  remote: Remote,
  refspec: string,
  githubToken?: string,
  dryRun?: boolean
): Promise<void> {
  const credential: PushOptions['credential'] =
    githubToken != null
      ? { type: 'Plain', username: 'x-access-token', password: githubToken }
      : ({ allowedTypes }) => ({
          type: allowedTypes.includes('SSHKeyFromAgent') ? 'SSHKeyFromAgent' : 'CredentialHelper',
        });

  const stopped = new Error('dry run');
  let rejected: string | undefined;

  try {
    await remote.push([refspec], {
      credential,
      callbacks: {
        pushNegotiation: () => {
          if (dryRun) {
            throw stopped;
          }
        },
        pushUpdateReference: (ref, status) => {
          if (status != null) {
            rejected = `${ref}: ${status}`;
          }
        },
      },
    });
  } catch (e) {
    if (e !== stopped) {
      throw e;
    }
  }

  if (rejected != null) {
    throw new Error(`The remote rejected ${rejected}`);
  }
}
