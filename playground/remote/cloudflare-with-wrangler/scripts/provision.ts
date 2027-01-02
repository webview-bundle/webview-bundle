import fs from 'node:fs/promises';
import { requireEnv, writeRemoteOutputs } from 'wvb-playground-tools';
import { cloudflareApi, getWorkerUrl } from 'wvb-playground-tools/cloudflare';
import { run } from 'wvb-playground-tools/run';
import { getResourceName } from 'wvb-playground-tools/stage';
import { findKvNamespaceId } from './kv.ts';

const GENERATED_CONFIG_FILE = 'wrangler.generated.json';

const accountId = requireEnv('CLOUDFLARE_ACCOUNT_ID');
const name = await getResourceName('wrangler');

if ((await cloudflareApi('GET', `/r2/buckets/${name}`)) == null) {
  await cloudflareApi('POST', '/r2/buckets', { name });
}
if ((await findKvNamespaceId(name)) == null) {
  await cloudflareApi('POST', '/storage/kv/namespaces', { title: name });
}
const kvNamespaceId = await findKvNamespaceId(name);
if (kvNamespaceId == null) {
  throw new Error(`KV namespace was not created: ${name}`);
}

const config = JSON.parse(await fs.readFile('wrangler.json', 'utf8'));
await fs.writeFile(
  GENERATED_CONFIG_FILE,
  JSON.stringify({
    ...config,
    name,
    account_id: accountId,
    r2_buckets: [{ binding: 'BUCKET', bucket_name: name }],
    kv_namespaces: [{ binding: 'KV', id: kvNamespaceId }],
  })
);
run('wrangler', ['deploy', '--config', GENERATED_CONFIG_FILE]);

await writeRemoteOutputs('cloudflare-with-wrangler', {
  type: 'cloudflare',
  baseUrl: await getWorkerUrl(name),
  accountId,
  bucket: name,
  kvNamespaceId,
});
