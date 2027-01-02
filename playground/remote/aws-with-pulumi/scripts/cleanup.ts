import { removeRemoteOutputs } from 'wvb-playground-tools';
import { pulumiDestroy } from 'wvb-playground-tools/pulumi';

await pulumiDestroy();
await removeRemoteOutputs('aws-with-pulumi');
