import { requireEnv, writeRemoteOutputs } from 'wvb-playground-tools';
import { getWorkerUrl } from 'wvb-playground-tools/cloudflare';
import { pulumiUp } from 'wvb-playground-tools/pulumi';
import { getResourceName } from 'wvb-playground-tools/stage';

interface Outputs {
  bucket: string;
  kvNamespaceId: string;
}

const accountId = requireEnv('CLOUDFLARE_ACCOUNT_ID');
const name = await getResourceName('pulumi');

const { bucket, kvNamespaceId } = await pulumiUp<Outputs>({ name, accountId });
await writeRemoteOutputs('cloudflare-with-pulumi', {
  type: 'cloudflare',
  baseUrl: await getWorkerUrl(name),
  accountId,
  bucket,
  kvNamespaceId,
});
