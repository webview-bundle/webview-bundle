import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';
import type { PackageJson } from 'type-fest';
import { ROOT_DIR } from './consts.ts';

export interface Workspace {
  pkg: PackageJson;
  name: string;
  path: string;
  absolutePath: string;
}

let workspaces: Workspace[] | null = null;

export async function loadAllWorkspaces(): Promise<Workspace[]> {
  if (workspaces != null) {
    return workspaces;
  }
  const packageJsons = await glob('**/package.json', {
    cwd: ROOT_DIR,
    dot: false,
    onlyFiles: true,
    ignore: ['**/node_modules', '**/.yarn', '**/target', '**/dist', '**/esm'],
  });
  const allWorkspaces: Workspace[] = [];
  for (const pkgFilepath of packageJsons) {
    const filepath = path.join(ROOT_DIR, pkgFilepath);
    const pkgRaw = await fs.readFile(filepath, 'utf8');
    const pkg: PackageJson = JSON.parse(pkgRaw);
    const workspace: Workspace = {
      pkg,
      name: pkg.name!,
      path: path.dirname(pkgFilepath),
      absolutePath: path.dirname(filepath),
    };
    allWorkspaces.push(workspace);
  }
  workspaces = allWorkspaces;
  return workspaces;
}
