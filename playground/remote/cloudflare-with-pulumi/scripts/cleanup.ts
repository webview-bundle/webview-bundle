import { findRemoteOutputs, removeRemoteOutputs } from 'wvb-playground-tools';
import { emptyR2Bucket } from 'wvb-playground-tools/cloudflare';
import { pulumiDestroy } from 'wvb-playground-tools/pulumi';

const outputs = await findRemoteOutputs('cloudflare-with-pulumi');
if (outputs?.type === 'cloudflare') {
  await emptyR2Bucket(outputs.bucket);
}
await pulumiDestroy();
await removeRemoteOutputs('cloudflare-with-pulumi');
