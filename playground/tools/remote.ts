import fs from 'node:fs/promises';
import path from 'node:path';
import type { RemoteConfig } from '@wvb/config/remote';

export interface LocalRemoteOutputs {
  type: 'local';
  baseUrl: string;
  baseDir: string;
}

export interface AwsRemoteOutputs {
  type: 'aws';
  baseUrl: string;
  bucket: string;
  region: string;
}

export interface CloudflareRemoteOutputs {
  type: 'cloudflare';
  baseUrl: string;
  accountId: string;
  bucket: string;
  kvNamespaceId: string;
}

/** What `provision` of a remote leaves behind for the later steps. Never holds credentials. */
export type RemoteOutputs = LocalRemoteOutputs | AwsRemoteOutputs | CloudflareRemoteOutputs;

const REMOTES_DIR = path.join(import.meta.dirname, '..', 'remote');

function outputsFilePath(remote: string): string {
  return path.join(REMOTES_DIR, remote, '.outputs.json');
}

export async function writeRemoteOutputs(remote: string, outputs: RemoteOutputs): Promise<void> {
  await fs.writeFile(outputsFilePath(remote), `${JSON.stringify(outputs, null, 2)}\n`);
}

export async function removeRemoteOutputs(remote: string): Promise<void> {
  await fs.rm(outputsFilePath(remote), { force: true });
}

export async function findRemoteOutputs(remote: string): Promise<RemoteOutputs | null> {
  try {
    return JSON.parse(await fs.readFile(outputsFilePath(remote), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw e;
  }
}

/** Outputs of the remote picked with the `REMOTE` environment variable. */
export async function loadRemoteOutputs(): Promise<RemoteOutputs> {
  const { REMOTE: remote = 'local' } = process.env;
  const outputs = await findRemoteOutputs(remote);
  if (outputs == null) {
    throw new Error(`Remote "${remote}" is not provisioned. Run its "provision" script first.`);
  }
  return outputs;
}

export async function remoteConfig(outputs: RemoteOutputs): Promise<RemoteConfig> {
  switch (outputs.type) {
    case 'local': {
      const { localRemote } = await import('@wvb/remote-local');
      return { baseUrl: outputs.baseUrl, ...localRemote({ baseDir: outputs.baseDir }) };
    }
    case 'aws': {
      const { awsRemote } = await import('@wvb/remote-aws');
      const { signature: _, ...remote } = awsRemote({
        bucket: outputs.bucket,
        aws: { region: outputs.region },
      });
      return { baseUrl: outputs.baseUrl, ...remote };
    }
    case 'cloudflare': {
      const { cloudflareRemote } = await import('@wvb/remote-cloudflare');
      return {
        baseUrl: outputs.baseUrl,
        ...cloudflareRemote({
          accountId: outputs.accountId,
          bucket: outputs.bucket,
          kvNamespaceId: outputs.kvNamespaceId,
          cloudflareConfig: { apiToken: requireEnv('CLOUDFLARE_API_TOKEN') },
          aws: {
            region: 'auto',
            credentials: {
              accessKeyId: requireEnv('CLOUDFLARE_R2_ACCESS_KEY_ID'),
              secretAccessKey: requireEnv('CLOUDFLARE_R2_SECRET_ACCESS_KEY'),
            },
          },
        }),
      };
    }
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value == null || value.length === 0) {
    throw new Error(`Environment variable ${name} is required.`);
  }
  return value;
}
