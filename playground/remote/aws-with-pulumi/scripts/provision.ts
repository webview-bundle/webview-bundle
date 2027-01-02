import { writeRemoteOutputs } from 'wvb-playground-tools';
import { pulumiUp } from 'wvb-playground-tools/pulumi';
import { getResourceName } from 'wvb-playground-tools/stage';

interface Outputs {
  baseUrl: string;
  bucket: string;
  region: string;
}

const { baseUrl, bucket, region } = await pulumiUp<Outputs>({
  name: await getResourceName('pulumi'),
  'aws:region': 'us-east-1',
});
await writeRemoteOutputs('aws-with-pulumi', { type: 'aws', baseUrl, bucket, region });
