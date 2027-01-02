import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { requireEnv } from './remote.ts';

const API_BASE_URL = 'https://api.cloudflare.com/client/v4';

interface ApiResponse<T> {
  success: boolean;
  errors: { code: number; message: string }[];
  result: T;
}

/** Calls the Cloudflare API of the account. Resolves to `null` if the resource does not exist. */
export async function cloudflareApi<T>(
  method: string,
  pathname: string,
  body?: unknown
): Promise<T | null> {
  const accountId = requireEnv('CLOUDFLARE_ACCOUNT_ID');
  const response = await fetch(`${API_BASE_URL}/accounts/${accountId}${pathname}`, {
    method,
    headers: {
      authorization: `Bearer ${requireEnv('CLOUDFLARE_API_TOKEN')}`,
      'content-type': 'application/json',
    },
    body: body != null ? JSON.stringify(body) : undefined,
  });
  if (response.status === 404) {
    return null;
  }
  const { success, errors, result } = (await response.json()) as ApiResponse<T>;
  if (!success) {
    throw new Error(`${method} ${pathname}: ${errors.map(x => x.message).join(', ')}`);
  }
  return result;
}

export async function getWorkerUrl(workerName: string): Promise<string> {
  const account = await cloudflareApi<{ subdomain: string }>('GET', '/workers/subdomain');
  if (account == null) {
    throw new Error('The Cloudflare account has no workers.dev subdomain.');
  }
  return `https://${workerName}.${account.subdomain}.workers.dev`;
}

/** Deletes every object, as only an empty R2 bucket can be deleted. */
export async function emptyR2Bucket(bucket: string): Promise<void> {
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${requireEnv('CLOUDFLARE_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: requireEnv('CLOUDFLARE_R2_ACCESS_KEY_ID'),
      secretAccessKey: requireEnv('CLOUDFLARE_R2_SECRET_ACCESS_KEY'),
    },
  });
  while (true) {
    const { Contents: objects = [] } = await client.send(
      new ListObjectsV2Command({ Bucket: bucket })
    );
    if (objects.length === 0) {
      return;
    }
    await client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: objects.map(({ Key }) => ({ Key })) },
      })
    );
  }
}
