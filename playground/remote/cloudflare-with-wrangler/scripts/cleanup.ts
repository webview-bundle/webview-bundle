import { removeRemoteOutputs } from 'wvb-playground-tools';
import { cloudflareApi, emptyR2Bucket } from 'wvb-playground-tools/cloudflare';
import { getResourceName } from 'wvb-playground-tools/stage';
import { findKvNamespaceId } from './kv.ts';

const name = await getResourceName('wrangler');

await cloudflareApi('DELETE', `/workers/scripts/${name}`);
const kvNamespaceId = await findKvNamespaceId(name);
if (kvNamespaceId != null) {
  await cloudflareApi('DELETE', `/storage/kv/namespaces/${kvNamespaceId}`);
}
if ((await cloudflareApi('GET', `/r2/buckets/${name}`)) != null) {
  await emptyR2Bucket(name);
  await cloudflareApi('DELETE', `/r2/buckets/${name}`);
}
await removeRemoteOutputs('cloudflare-with-wrangler');
